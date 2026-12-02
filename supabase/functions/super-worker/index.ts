import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { calculateLineTotalCents, calculateQuantityFromValueCents, calculateValueLineTotalCents, isValidSalesQuantity, isValueSaleEnabled, selectEffectiveUnitPriceCents, sumDecimalQuantities } from "../_shared/sales-rules.js";
import { isLegacyMercadoPagoWebhookNotice, isAsaasPixEnabled } from "./payment-provider-policy.ts";
import { checkoutPaymentMethodError } from "../_shared/checkout-payment-policy.ts";
import { generatePickupCode } from "../_shared/pickup-code.ts";
import { normalizeItemPreference } from "../_shared/item-preferences.ts";
import { formatDropoff, normalizeConfirmedDeliveryCoordinates, hasMultipleDeliveryAddresses } from "../_shared/delivery-quote.ts";
import { readLalamoveCredentials, readLalamoveEnvironment } from "../_shared/lalamove-environment.ts";
import { calculateServerDelivery, orderTotals, validateCheckoutDelivery } from "./delivery-order.ts";
import { getCommercialSchedule } from "../_shared/commercial-calendar.js";
import { getActiveDailyCategoryDiscount, calculateDailyDiscountedPriceCents, calculateBestUnitPriceCents } from "../_shared/daily-category-discounts.js";
import { isDailyRecipeKitAvailable, areDailyRecipeKitItemsAvailable } from "../_shared/daily-recipe-kits.js";

function buildMarketChecklistItems(items: any[]) {
  return (Array.isArray(items) ? items : []).flatMap((item: any) => {
    if (item?.is_kit === true && Array.isArray(item.kit_items)) {
      return item.kit_items.map((component: any) => ({
        id: String(component.product_id),
        name: String(component.name),
        qty: Number(component.quantity) * Number(item.qty || 1),
        bought: false,
        kit_name: String(item.name || "Kit"),
      }));
    }
    return [{ id: item.id, name: item.name, qty: item.qty, bought: false }];
  });
}

function isValidCpf(value: string) { const cpf = String(value || "").replace(/\D/g, ""); if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false; const calc = (base: string, factor: number) => { let sum = 0; for (const digit of base) sum += Number(digit) * factor--; const mod = (sum * 10) % 11; return mod === 10 ? 0 : mod; }; return calc(cpf.slice(0, 9), 10) === Number(cpf[9]) && calc(cpf.slice(0, 10), 11) === Number(cpf[10]); }

function isValidCnpj(value: string) {
  const cnpj = String(value || "").replace(/\D/g, "");
  if (!/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
  const digit = (base: string, weights: number[]) => {
    const sum = base.split("").reduce((total, char, index) => total + Number(char) * weights[index], 0);
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };
  const first = digit(cnpj.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = digit(cnpj.slice(0, 12) + String(first), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return first === Number(cnpj[12]) && second === Number(cnpj[13]);
}

 function isOrderRateLimitError(error: any) {
  return error?.code === "P0001" && error?.message === "ORDER_RATE_LIMIT";
}

function isValidCpfOrCnpj(value: string) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length === 11 ? isValidCpf(digits) : digits.length === 14 && isValidCnpj(digits);
}

function nextManausDueDate() {
  // Use tomorrow in Manaus (UTC-4), because the documentation does not confirm same-day due dates.
  const localDate = new Date(Date.now() - 4 * 60 * 60 * 1000);
  localDate.setUTCHours(0, 0, 0, 0);
  localDate.setUTCDate(localDate.getUTCDate() + 1);
  return localDate.toISOString().slice(0, 10);
}

function sanitizeAsaasLogValue(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const sanitized = String(value)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]")
    .replace(/(?<!\d)\+?(?:\d[\s()./-]*){9,14}\d(?![\s()./-]*\d)/g, (match) => {
      const digitCount = (match.match(/\d/g) || []).length;
      return digitCount >= 10 && digitCount <= 15 ? "[REDACTED_NUMBER]" : match;
    });
  return sanitized.slice(0, 200);
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const MAX_JSON_BODY_BYTES = 64 * 1024;
async function readJsonBody(req: Request): Promise<any> {
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
      throw new RangeError("BODY_TOO_LARGE");
    }
  }
  if (!req.body) return {};
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      await reader.cancel();
      throw new RangeError("BODY_TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new SyntaxError("INVALID_JSON");
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = new URL(req.url);
  let requestBody: any = {};
  if (req.method === "POST") {
    try {
      requestBody = await readJsonBody(req);
    } catch (error) {
      if (error instanceof RangeError) return json({ error: "Corpo da requisição excede o limite de 65536 bytes." }, 413);
      return json({ error: "Corpo JSON inválido." }, 400);
    }
    if (!requestBody || typeof requestBody !== "object" || Array.isArray(requestBody)) {
      return json({ error: "Corpo JSON inválido." }, 400);
    }
  }
  if (isLegacyMercadoPagoWebhookNotice(url, requestBody)) {
    return json({ error: "Webhook do Mercado Pago desativado.", received: true, ignored: true }, 410);
  }
  const earlyBody = requestBody;
  const earlyBodyType = String(earlyBody?.type || earlyBody?.topic || "");
  if (earlyBodyType && earlyBodyType !== "payment") return json({ received: true, ignored: true });
  if (req.method === "GET") {
    const orderId = url.searchParams.get("order_id");
    if (!orderId || orderId.length > 100) return json({ error: "Pedido inválido." }, 400);
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return json({ error: "Configuração interna incompleta." }, 500);
    const bearer = req.headers.get("Authorization") || "";
    const accessToken = bearer.startsWith("Bearer ") ? bearer.slice(7) : "";
    if (!accessToken) return json({ error: "Sessão necessária." }, 401);
    const authClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") || "", { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(accessToken);
    if (authError || !authData?.user) return json({ error: "Sessão inválida." }, 401);
    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.from("orders").select("id,status,user_id,is_test_order").eq("id", orderId).maybeSingle();
    if (error) return json({ error: "Não foi possível consultar o pedido." }, 500);
    if (!data) return json({ error: "Pedido não encontrado." }, 404);
    const { data: adminMembership } = await db.from("admin_users").select("user_id").eq("user_id", authData.user.id).maybeSingle();
    const isAdmin = !!adminMembership;
    if (data.user_id !== authData.user.id && !isAdmin) return json({ error: "Acesso negado." }, 403);
    if (data.is_test_order === true && !isAdmin) return json({ error: "Pedido não encontrado." }, 404);
    return json({ orderId: data.id, status: data.status });
  }
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  let asaasFailureContext: {
    db: any;
    orderId: string;
    total: number;
    baseUrl: string;
    paymentId: string;
    customerId: string;
    paymentRequestStarted: boolean;
    paymentRequestResolved: boolean;
  } | null = null;

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return json({ error: "Configuração interna do servidor incompleta." }, 500);
    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const body = requestBody;
    const checkoutIdempotencyKey = String(body?.checkout_idempotency_key || "").trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(checkoutIdempotencyKey)) {
      return json({ error: "Chave de tentativa de checkout inválida. Atualize a página e tente novamente." }, 400);
    }
    const bearer = req.headers.get("Authorization") || "";
    const accessToken = bearer.startsWith("Bearer ") ? bearer.slice(7) : "";
    if (!accessToken) return json({ error: "Sessão inválida. Entre novamente e tente o pedido." }, 401);
    const authClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") || "", { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(accessToken);
    if (authError || !authData?.user) return json({ error: "Sessão expirada. Entre novamente e tente o pedido." }, 401);
    // Anonymous Auth sessions are allowed only on this POST checkout endpoint.
    // GET order-status access remains bound to auth.uid(); dispatch/management functions
    // continue enforcing non-anonymous sessions independently.
    const isAnonymousCheckout = authData.user.is_anonymous === true;
    const orderUserId = authData.user.id;
    const { data: adminMembership, error: adminMembershipError } = await db.from("admin_users")
      .select("user_id").eq("user_id", orderUserId).maybeSingle();
    if (adminMembershipError) return json({ error: "Não foi possível validar as permissões da conta." }, 503);
    const isAdmin = !!adminMembership;
    let asaasEnabled = Deno.env.get("ASAAS_ENABLED") === "true";
    let asaasApiKey = asaasEnabled ? (Deno.env.get("ASAAS_API_KEY") || "") : "";
    const { data: priorAttempt, error: priorAttemptError } = await db.from("checkout_idempotency")
      .select("order_id,user_id,request_hash")
      .eq("idempotency_key", checkoutIdempotencyKey)
      .maybeSingle();
    if (priorAttemptError) return json({ error: "Não foi possível verificar esta tentativa de checkout." }, 503);
    if (priorAttempt && String(priorAttempt.user_id) !== orderUserId) {
      return json({ error: "Esta chave de checkout pertence a outra conta." }, 409);
    }
    let priorOrder: any = null;
    if (priorAttempt) {
      const { data: existingOrder, error: existingOrderError } = await db.from("orders")
        .select("id,status,total,payment_id,pix_qr_code,pix_qr_code_base64,pickup_code,payment_provider,payment_method,delivery_address,delivery_coordinates,delivery_vehicle,delivery_weight_kg,delivery_fee,delivery_fee_original,delivery_discount,promo_code,scheduled_for")
        .eq("id", String(priorAttempt.order_id)).eq("user_id", orderUserId).maybeSingle();
      if (existingOrderError || !existingOrder) return json({ error: "Não foi possível recuperar o pedido desta tentativa." }, 503);
      priorOrder = existingOrder;
      asaasEnabled = String(existingOrder.payment_provider || "") === "asaas" || String(existingOrder.payment_method || "") === "Asaas Pix";
      asaasApiKey = asaasEnabled ? (Deno.env.get("ASAAS_API_KEY") || "") : "";
    }

    const customer = body?.customer;
    const requestedItems = body?.items;
    const paymentMethod = String(body?.paymentMethod || "pix").toLowerCase();
    if (isAnonymousCheckout && paymentMethod !== "pix") {
      return json({ error: "Sessões de compra sem conta podem concluir somente pedidos Pix." }, 403);
    }
    if (paymentMethod === "pix_test" && !isAdmin) {
      return json({ error: "Pagamento de teste disponível somente para administradores." }, 403);
    }
    const MIN_ORDER_SUBTOTAL_CENTS = 3000;
    const paymentMethodError = checkoutPaymentMethodError(paymentMethod);
    if (paymentMethodError) return json({ error: paymentMethodError }, 400);
    // A mesma chave de idempotência sempre recupera a cobrança Pix já criada,
    // sem recalcular preços ou alterar o total por mudança de horário/regra.
    if (priorOrder && paymentMethod === "pix") {
      if (String(priorOrder.status || "").toLowerCase() === "cancelada") {
        return json({ error: "Este pedido desta tentativa já foi cancelado. Confira Meus pedidos antes de iniciar outro checkout." }, 409);
      }
      if (priorOrder.pix_qr_code) {
        return json({
          order: { id: priorOrder.id, status: priorOrder.status, total: priorOrder.total, delivery_fee: priorOrder.delivery_fee, delivery_fee_original: priorOrder.delivery_fee_original, delivery_discount: priorOrder.delivery_discount, promo_code: priorOrder.promo_code, pickupCode: priorOrder.pickup_code },
          paymentId: priorOrder.payment_id,
          qrCode: priorOrder.pix_qr_code,
          qrCodeBase64: priorOrder.pix_qr_code_base64,
          paymentStatus: String(priorOrder.status || "").toLowerCase() === "pagamento confirmado" ? "CONFIRMED" : "PENDING",
        });
      }
    }
    if (!isAsaasPixEnabled(paymentMethod, asaasEnabled)) {
      return json({ error: "Pagamento Pix está disponível somente pelo Asaas." }, 503);
    }
    if (!customer || !Array.isArray(requestedItems) || requestedItems.length < 1 || requestedItems.length > 50) {
      return json({ error: "Pedido inválido: informe os dados do cliente e os produtos." }, 400);
    }
    const name = String(customer.name ?? "").trim().slice(0, 120);
    const phone = String(customer.phone ?? "").trim().slice(0, 40);
    const cpf = paymentMethod === "pix" ? String(customer.cpf ?? "").replace(/\D/g, "").slice(0, 11) : "";
    const validPixDocument = paymentMethod === "pix" && isValidCpf(cpf);
    // Asaas does not require email for customer creation; never collect or substitute one.
    const email = "";
    const requestedDeliveryType = String(customer.deliveryType ?? body?.delivery_type ?? "");
    const deliveryAddressInput = customer.deliveryAddress || customer.delivery_address || body?.delivery_address || null;
    const deliveryCoordinatesInput = customer.deliveryCoordinates || customer.delivery_coordinates || body?.delivery_coordinates || null;
    let deliveryActive = false;
    let deliveryMotoLimitKg = 8;
    if (requestedDeliveryType === "delivery" || (requestedDeliveryType === "pickup_uber" && !priorOrder)) {
      const { data: deliverySettings, error: deliverySettingsError } = await db.from("delivery_settings")
        .select("delivery_ativa,moto_limite_kg").eq("singleton", true).maybeSingle();
      if (deliverySettingsError || !deliverySettings) return json({ error: "Não foi possível validar a configuração de entrega." }, 503);
      deliveryActive = deliverySettings.delivery_ativa === true;
      deliveryMotoLimitKg = Number(deliverySettings.moto_limite_kg || 8);
    }
    const deliveryAccess = validateCheckoutDelivery({
      deliveryType: requestedDeliveryType, paymentMethod, isAdmin, deliveryActive,
    });
    if (!deliveryAccess.ok) return json({ error: deliveryAccess.error }, deliveryAccess.status);
    const deliveryType = requestedDeliveryType;
    const deliverySchedule = deliveryType === "delivery" ? getCommercialSchedule() : null;
    const scheduledFor = deliveryType === "delivery"
      ? (priorOrder ? (priorOrder.scheduled_for || null) : (deliverySchedule?.scheduledFor || null))
      : null;
    if (paymentMethod === "pix" && !asaasApiKey) {
      return json({ error: "Asaas Pix ainda não está configurado." }, 503);
    }
    let normalizedDeliveryAddress: { street: string; number: string; postal_code?: string; neighborhood: string; complement?: string; reference?: string } | null = null;
    let normalizedDeliveryCoordinates: { lat: string; lng: string } | null = null;
    let address = "Av. Lourenço da Silva Braga, 700 (em frente à feira)";
    if (deliveryType === "delivery") {
      const rawAddress = deliveryAddressInput || {};
      if (hasMultipleDeliveryAddresses(rawAddress)) return json({ error: "Coloque só um endereço. Use o campo Referência para pontos próximos." }, 400);
      if (String(rawAddress.complement || "").trim().length > 60 || String(rawAddress.reference || "").trim().length > 120) return json({ error: "Confira o complemento e a referência. Use apenas informações curtas." }, 400);
      normalizedDeliveryCoordinates = normalizeConfirmedDeliveryCoordinates(deliveryCoordinatesInput);
      if (!normalizedDeliveryCoordinates) return json({ error: "Confira se o pino está na sua casa e confirme o endereço no mapa." }, 400);
      normalizedDeliveryAddress = {
        postal_code: String(rawAddress.postal_code || "").replace(/\D/g, "").slice(0, 8),
        street: String(rawAddress.street || "").trim().slice(0, 160),
        number: String(rawAddress.number || "").trim().slice(0, 30),
        neighborhood: String(rawAddress.neighborhood || "").trim().slice(0, 100),
        ...(String(rawAddress.complement || "").trim() ? { complement: String(rawAddress.complement).trim().slice(0, 60) } : {}),
        ...(String(rawAddress.reference || "").trim() ? { reference: String(rawAddress.reference).trim().slice(0, 120) } : {}),
      };
      try {
        address = formatDropoff(normalizedDeliveryAddress);
      } catch {
        return json({ error: "Informe rua, número e bairro para a entrega." }, 400);
      }
    }
    let pickupCode = priorOrder?.pickup_code || (deliveryType === "pickup_uber" || (deliveryType === "pickup_store" && paymentMethod === "pix_test")
      ? generatePickupCode()
      : null);
    if (!name || phone.replace(/\D/g, "").length < 8 || (email && !/^\S+@\S+\.\S+$/.test(email))) {
      return json({ error: "Confira seu nome e WhatsApp." }, 400);
    }
    if (paymentMethod === "pix" && !validPixDocument) {
      return json({ error: "Informe um CPF válido para gerar o Pix." }, 400);
    }

    const requestedById = new Map<string, { saleMode: string; qtyValues: number[]; amountValues: number[] }>();
    const itemPreferencesById = new Map<string, { item_note: string; substitution_preference: 'replace' | 'remove' | 'call' }>();
    const kitIdByCartId = new Map<string, string>();
    for (const item of requestedItems) {
      const id = String(item?.id ?? "").trim();
      const preference = normalizeItemPreference(item?.item_note, item?.substitution_preference);
      if (!preference) return json({ error: "Confira a observação e a preferência de substituição do item." }, 400);
      if (id) itemPreferencesById.set(id, preference);
      const saleMode = String(item?.sale_mode || "kg");
      if (!id || !["kg", "value", "kit"].includes(saleMode)) {
        return json({ error: "Produto ou modo de compra inválido." }, 400);
      }
      const current = requestedById.get(id) || { saleMode, qtyValues: [], amountValues: [] };
      if (current.saleMode !== saleMode) {
        return json({ error: "O mesmo produto não pode misturar compra por kg e por valor no mesmo pedido." }, 400);
      }
      if (saleMode === "kit") {
        const kitId = String(item?.kit_id || "").trim();
        const qty = Number(item?.qty);
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(kitId) || id !== "kit:" + kitId) {
          return json({ error: "Kit inválido. Atualize a feira e tente novamente." }, 400);
        }
        if (!Number.isSafeInteger(qty) || qty < 1 || qty > 10) return json({ error: "A quantidade do kit deve ser de 1 a 10 unidades." }, 400);
        kitIdByCartId.set(id, kitId);
        current.qtyValues.push(qty);
      } else if (saleMode === "value") {
        const amountCents = Number(item?.amount_cents);
        if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
          return json({ error: "Informe um valor em reais válido para o produto." }, 400);
        }
        current.amountValues.push(amountCents);
      } else {
        const qty = Number(item?.qty);
        if (!Number.isFinite(qty) || qty <= 0) {
          return json({ error: "Quantidade ou produto inválido." }, 400);
        }
        current.qtyValues.push(qty);
      }
      requestedById.set(id, current);
    }

    const ids = [...requestedById.keys()];
    const kitCartIds = ids.filter((id) => id.startsWith("kit:"));
    const kitIds = [...new Set(kitCartIds.map((id) => kitIdByCartId.get(id)).filter(Boolean))];
    const regularProductIds = ids.filter((id) => !id.startsWith("kit:"));
    const qtyById = new Map<string, number>();
    const amountCentsById = new Map<string, number>();
    const saleModeById = new Map<string, string>();

    let regularProducts: any[] = [];
    if (regularProductIds.length) {
      const { data: productRows, error: productsError } = await db.from("products")
        .select("id,name,price,old_price,category,image,available,resale_enabled,delivery_unit_weight_kg,delivery_bulky").in("id", regularProductIds);
      if (productsError) throw productsError;
      if (!productRows || productRows.length !== regularProductIds.length) return json({ error: "Um ou mais produtos não existem mais. Atualize a feira e tente novamente." }, 409);
      if (productRows.some((p: any) => p.available !== true)) return json({ error: "Um dos produtos está indisponível. Atualize a feira e tente novamente." }, 409);
      regularProducts = productRows;
    }

    let kitProducts: any[] = [];
    if (kitIds.length) {
      const { data: kitRows, error: kitsError } = await db.from("daily_recipe_kits")
        .select("id,slug,name,description,image_url,fixed_price,weekday,is_active,sort_order").in("id", kitIds).eq("is_active", true).order("sort_order", { ascending: true });
      if (kitsError) return json({ error: "Não foi possível confirmar a disponibilidade dos kits agora. Tente novamente." }, 503);
      if (!kitRows || kitRows.length !== kitIds.length || kitRows.some((kit: any) => !isDailyRecipeKitAvailable(kit, new Date()))) {
        return json({ error: "Um kit saiu do horário de compra ou está indisponível. Atualize a feira para removê-lo da sacola." }, 409);
      }
      const { data: kitItemRows, error: kitItemsError } = await db.from("daily_recipe_kit_items")
        .select("kit_id,product_id,quantity,sort_order").in("kit_id", kitIds).order("sort_order", { ascending: true });
      if (kitItemsError) return json({ error: "Não foi possível confirmar os itens dos kits agora. Tente novamente." }, 503);
      const componentIds = [...new Set((kitItemRows || []).map((item: any) => String(item.product_id)))];
      if (!componentIds.length || kitRows.some((kit: any) => !(kitItemRows || []).some((item: any) => String(item.kit_id) === String(kit.id)))) {
        return json({ error: "Um kit está sem composição cadastrada. Atualize a feira e tente novamente." }, 409);
      }
      const { data: componentProducts, error: componentsError } = await db.from("products")
        .select("id,name,price,category,image,available,delivery_unit_weight_kg,delivery_bulky").in("id", componentIds);
      if (componentsError) throw componentsError;
      if (!areDailyRecipeKitItemsAvailable(kitItemRows || [], componentProducts || []) ||
          (componentProducts || []).length !== componentIds.length) {
        return json({ error: "Um item de um kit está indisponível ou sem estoque. Atualize a feira para remover o kit da sacola." }, 409);
      }
      const { data: componentSalesRules, error: componentRulesError } = await db.from("product_sales_rules")
        .select("product_id,sale_unit").in("product_id", componentIds);
      if (componentRulesError) return json({ error: "Não foi possível confirmar as unidades dos itens do kit agora. Tente novamente." }, 503);
      const componentById = new Map((componentProducts || []).map((product: any) => [String(product.id), product]));
      const componentRuleById = new Map((componentSalesRules || []).map((rule: any) => [String(rule.product_id), rule]));
      kitProducts = kitRows.map((kit: any) => {
        const kitComponents = (kitItemRows || []).filter((item: any) => String(item.kit_id) === String(kit.id)).map((item: any) => {
          const product = componentById.get(String(item.product_id));
          const saleUnit = String(componentRuleById.get(String(item.product_id))?.sale_unit || "");
          const quantity = Number(item.quantity);
          return { product_id: String(product.id), name: String(product.name), category: String(product.category || ""), image: product.image || null, quantity, sale_unit: saleUnit, unit_price: Number(product.price) };
        });
        const weightKg = kitComponents.reduce((sum: number, component: any) => {
          const product = componentById.get(component.product_id);
          const isKg = ["kg", "quilo", "quilograma"].includes(String(component.sale_unit).toLowerCase()) || /\(\s*kg\s*\)/i.test(String(product.name));
          const unitWeight = product.delivery_unit_weight_kg == null ? 1 : Number(product.delivery_unit_weight_kg);
          return sum + (isKg ? component.quantity : unitWeight * component.quantity);
        }, 0);
        const bulky = kitComponents.some((component: any) => componentById.get(component.product_id)?.delivery_bulky === true);
        return {
          id: "kit:" + String(kit.id), kit_id: String(kit.id), name: String(kit.name),
          description: String(kit.description || ""), category: "Kits do dia 🧺",
          image: kit.image_url || kitComponents.find((component: any) => component.image)?.image || null,
          price: Number(kit.fixed_price), old_price: null, available: true, resale_enabled: false,
          delivery_unit_weight_kg: Math.max(0.001, Math.round(weightKg * 1000) / 1000), delivery_bulky: bulky,
          is_kit: true, product_type: "combo", kit_items: kitComponents,
        };
      });
    }
    const products: any[] = [...regularProducts, ...kitProducts];

    let dailyDiscountRules: any[] = [];
    if (regularProductIds.length) {
      const result = await db.from("daily_category_discounts").select("weekday,category,percent,is_active,excluded_product_ids").eq("is_active", true);
      if (result.error) {
        console.error("super-worker", { code: "DAILY_DISCOUNT_RULES_LOOKUP_FAILED", stage: "validate_daily_discount" });
        return json({ error: "Não foi possível confirmar os descontos da feira agora. Tente novamente." }, 503);
      }
      dailyDiscountRules = result.data || [];
    }

    // Revenda is priced from the private counter-price table, never from client payload or public cache.
    const resaleBalconyPrices: any[] = [];
    let resaleBalconyError: any = null;
    if (regularProductIds.length) {
      const result = await db.rpc("service_get_product_resale_prices", { p_product_ids: regularProductIds });
      resaleBalconyError = result.error;
      if (!result.error && Array.isArray(result.data)) resaleBalconyPrices.push(...result.data);
    }
    if (resaleBalconyError) {
      console.error("super-worker", { code: "RESALE_BALCONY_LOOKUP_FAILED", stage: "validate_resale_price" });
      return json({ error: "Não foi possível confirmar os preços de revenda agora. Tente novamente." }, 503);
    }
    const resaleBalconyById = new Map((resaleBalconyPrices || []).map((row: any) => [
      String(row.product_id),
      row.preco_balcao == null ? null : Number(row.preco_balcao),
    ]));

    let salesRules: any[] = [];
    let salesRulesError: any = null;
    if (regularProductIds.length) {
      const result = await db.from("product_sales_rules")
        .select("product_id,sale_unit,quantity_step,min_quantity,max_quantity,allow_value_sale,value_min_kg")
        .in("product_id", regularProductIds);
      salesRules = result.data || [];
      salesRulesError = result.error;
      if (salesRulesError) console.error("super-worker", { code: "SALES_RULES_FALLBACK" });
    }
    const salesRulesById = new Map((salesRulesError ? [] : salesRules).map((rule: any) => [String(rule.product_id), rule]));

    const hasValueSale = [...requestedById.values()].some((entry) => entry.saleMode === "value");

    for (const [id, entry] of requestedById) {
      saleModeById.set(id, entry.saleMode);
      const rule = salesRulesById.get(id) || null;
      if (entry.saleMode === "kit") {
        const accumulatedQty = sumDecimalQuantities(entry.qtyValues);
        if (accumulatedQty === null || !Number.isSafeInteger(accumulatedQty) || accumulatedQty < 1 || accumulatedQty > 10) {
          return json({ error: "A quantidade do kit deve ser de 1 a 10 unidades." }, 400);
        }
        qtyById.set(id, accumulatedQty);
        continue;
      }
      if (entry.saleMode === "value") {
        if (!rule || !isValueSaleEnabled(rule) || salesRulesError) {
          return json({ error: "A compra por valor está disponível somente para produtos vendidos por kg." }, 400);
        }
        if (!entry.amountValues.every((amount) => Number.isSafeInteger(amount) && amount > 0)) {
          return json({ error: "Informe um valor em reais válido para o produto." }, 400);
        }
        const totalAmountCents = entry.amountValues.reduce((sum, amount) => sum + amount, 0);
        if (!Number.isSafeInteger(totalAmountCents)) return json({ error: "Valor total inválido." }, 400);
        amountCentsById.set(id, totalAmountCents);
      } else {
        const accumulatedQty = sumDecimalQuantities(entry.qtyValues);
        if (accumulatedQty === null ||
            !entry.qtyValues.every((requestedQty) => isValidSalesQuantity(requestedQty, rule, "kg")) ||
            !isValidSalesQuantity(accumulatedQty, rule, "kg")) {
          return json({ error: "Quantidade inválida para a unidade de venda deste produto." }, 400);
        }
        qtyById.set(id, accumulatedQty);
      }
    }

    const pricingVersion = String(body?.pricing_version || "");
    if (pricingVersion && pricingVersion !== "resale-v1") {
      return json({ error: "Versão de cálculo de preços não reconhecida. Atualize a feira e tente novamente." }, 409);
    }
    if (hasValueSale && pricingVersion !== "resale-v1") {
      return json({ error: "Atualize a loja para usar a compra por valor com a cotação de preços atual." }, 409);
    }

    const items: any[] = [];
    let subtotalCents = 0;
    for (const p of products as any[]) {
      const saleMode = saleModeById.get(p.id) || "kg";
      let qty = qtyById.get(p.id) || 0;
      const amountCents = amountCentsById.get(p.id) || null;
      const normalPriceCents = Math.round(Number(p.price) * 100);
      if (p.is_kit === true) {
        if (saleMode !== "kit" || !Number.isSafeInteger(normalPriceCents) || normalPriceCents <= 0 || !Number.isSafeInteger(qty) || qty < 1 || qty > 10) {
          return json({ error: "Kit inválido ou indisponível. Atualize a feira e tente novamente." }, 409);
        }
        const lineTotalCents = calculateLineTotalCents(normalPriceCents, qty);
        if (lineTotalCents === null || !Number.isSafeInteger(lineTotalCents) || lineTotalCents <= 0) return json({ error: "Preço do kit inválido." }, 409);
        subtotalCents += lineTotalCents;
        if (!Number.isSafeInteger(subtotalCents)) return json({ error: "Valor total inválido." }, 400);
        items.push({
          id: p.id, kit_id: p.kit_id, name: p.name, description: p.description, category: "Kits do dia 🧺", image: p.image,
          price: normalPriceCents / 100, qty, sale_mode: "kit", line_total_cents: lineTotalCents,
          is_kit: true, product_type: "combo", kit_items: p.kit_items,
          ...(itemPreferencesById.has(String(p.id)) ? itemPreferencesById.get(String(p.id))! : { item_note: '', substitution_preference: 'call' }),
        });
        continue;
      }
      if (!Number.isFinite(Number(p.price)) || !Number.isSafeInteger(normalPriceCents) || normalPriceCents <= 0) {
        console.error("super-worker", { code: "PRODUCT_PRICE_INVALID", stage: "validate_product_price" });
        return json({ error: "Um produto está com preço inválido. Avise a loja antes de tentar novamente." }, 409);
      }

      const rule = salesRulesById.get(p.id) || null;
      if (saleMode === "value") {
        const normalQuantity = calculateQuantityFromValueCents(amountCents!, normalPriceCents, Number(rule?.max_quantity || 100));
        if (normalQuantity === null || !isValidSalesQuantity(normalQuantity, rule, "value")) {
          return json({ error: "O valor escolhido ultrapassa o limite de 100 kg ou gera uma quantidade inválida." }, 400);
        }
        qty = normalQuantity;
      }

      const dailyDiscountPercent = getActiveDailyCategoryDiscount(dailyDiscountRules || [], p.category, p.id, new Date());
      const dailyDiscountedPriceCents = dailyDiscountPercent
        ? calculateDailyDiscountedPriceCents(normalPriceCents, p.old_price == null ? null : Math.round(Number(p.old_price) * 100), dailyDiscountPercent)
        : normalPriceCents;
      const balconyPrice = resaleBalconyById.get(String(p.id));
      const resalePriceCents = balconyPrice == null ? NaN : Math.round(Number(balconyPrice) * 100);
      const resaleIsValid = Number.isSafeInteger(resalePriceCents) && resalePriceCents > 0 && resalePriceCents < normalPriceCents;
      const resaleEligible = pricingVersion === "resale-v1" && p.resale_enabled === true && qty >= 10 && resaleIsValid;
      const effectivePriceCents = calculateBestUnitPriceCents(
        normalPriceCents,
        p.old_price == null ? null : Math.round(Number(p.old_price) * 100),
        dailyDiscountPercent,
        resaleEligible ? resalePriceCents : null,
      );
      if (pricingVersion === "resale-v1" && p.resale_enabled === true && balconyPrice != null && !resaleIsValid) {
        console.warn("super-worker", { code: "RESALE_SKIPPED_NOT_BELOW_NORMAL", stage: "calculate_item_price" });
      }

      if (saleMode === "value" && effectivePriceCents !== normalPriceCents) {
        qty = calculateQuantityFromValueCents(amountCents!, effectivePriceCents, Number(rule?.max_quantity || 100)) || 0;
      }
      const minimumValueSaleKg = Number(rule?.value_min_kg ?? 1);
      const minValueSaleCents = Math.ceil(normalPriceCents * minimumValueSaleKg);
      const valueLineTotalCents = saleMode === "value"
        ? (qty + 1e-9 < minimumValueSaleKg
          ? null
          : calculateValueLineTotalCents(amountCents!, minValueSaleCents, qty, rule))
        : null;
      if (saleMode === "value" && valueLineTotalCents === null) {
        return json({ error: "O valor escolhido não atende ao mínimo ou ao limite de peso deste produto." }, 400);
      }

      const calculatedLineTotalCents = calculateLineTotalCents(effectivePriceCents, qty);
      const lineTotalCents = saleMode === "value" ? valueLineTotalCents : calculatedLineTotalCents;
      if (lineTotalCents === null || !Number.isSafeInteger(lineTotalCents) || lineTotalCents <= 0) {
        return json({ error: "Valor total inválido." }, 400);
      }
      subtotalCents += lineTotalCents;
      if (!Number.isSafeInteger(subtotalCents)) return json({ error: "Valor total inválido." }, 400);
      items.push({
        id: p.id, name: p.name, category: p.category, image: p.image,
        price: effectivePriceCents / 100, qty, sale_mode: saleMode,
        line_total_cents: lineTotalCents,
        daily_discount_percent: dailyDiscountPercent && dailyDiscountedPriceCents < normalPriceCents && effectivePriceCents === dailyDiscountedPriceCents ? dailyDiscountPercent : null,
        ...(saleMode === "value" ? { amount_cents: amountCents } : {}),
        ...(itemPreferencesById.has(String(p.id)) ? itemPreferencesById.get(String(p.id))! : { item_note: '', substitution_preference: 'call' }),
      });
    }

    // REMOVER ESSA COMPATIBILIDADE até 2026-12-06.
    // Clientes sem versão recebem temporariamente o preço normal, igual à loja antiga.
    if (!pricingVersion) {
      console.warn("super-worker", {
        code: "LEGACY_NORMAL_PRICE_COMPAT",
        stage: "legacy_pricing_compat",
        remove_after: "2026-12-06",
      });
    }

    const quoteProvided = body?.pricing_quote !== undefined && body?.pricing_quote !== null;
    if (pricingVersion === "resale-v1" || quoteProvided) {
      const quote = body?.pricing_quote;
      const quoteItems = Array.isArray(quote?.items) ? quote.items : [];
      const quoteById = new Map<string, any>();
      for (const item of quoteItems) {
        const id = String(item?.id ?? "");
        if (!id || quoteById.has(id)) {
          return json({ error: "A cotação de preços da loja é inválida. Atualize a página e tente novamente." }, 409);
        }
        quoteById.set(id, item);
      }
      const quoteMatches = quoteItems.length === items.length &&
        items.every((item: any) => {
          const quoted = quoteById.get(String(item.id));
          return quoted && Number(quoted.qty) === item.qty &&
            String(quoted.sale_mode || "kg") === item.sale_mode &&
            Number.isInteger(quoted.unit_price_cents) &&
            quoted.unit_price_cents === Math.round(item.price * 100) &&
            (item.sale_mode !== "kit" || String(quoted.kit_id || "") === String(item.kit_id || "")) &&
            (item.sale_mode !== "value" ||
              (Number.isSafeInteger(quoted.line_total_cents) &&
                quoted.line_total_cents === item.line_total_cents &&
                Number.isSafeInteger(quoted.amount_cents) && quoted.amount_cents === item.amount_cents));
        }) &&
        Number.isInteger(quote?.subtotal_cents) &&
        quote.subtotal_cents === subtotalCents;
      if (!quoteMatches) {
        return json({ error: "Os preços da feira mudaram. A sacola foi recalculada; confira os novos valores antes de continuar.", pricing_update: { subtotal_cents: subtotalCents, items: items.map((item: any) => ({ id: item.id, qty: item.qty, sale_mode: item.sale_mode, unit_price_cents: Math.round(item.price * 100), line_total_cents: item.line_total_cents, daily_discount_percent: item.daily_discount_percent, ...(item.sale_mode === "kit" ? { kit_id: item.kit_id } : {}), ...(item.sale_mode === "value" ? { amount_cents: item.amount_cents } : {}) })) } }, 409);
      }
    }

    const subtotal = subtotalCents / 100;
    if (subtotalCents < MIN_ORDER_SUBTOTAL_CENTS) {
      return json({ error: deliveryType === "delivery"
        ? "Pedido mínimo de R$ 30,00 em produtos para entrega."
        : "Pedido mínimo de R$ 30,00 em produtos para retirada." }, 400);
    }
    let deliveryQuote: Awaited<ReturnType<typeof calculateServerDelivery>> | null = null;
    if (deliveryType === "delivery") {
      if (priorOrder) {
        const storedAddress = priorOrder.delivery_address;
        const sameStoredAddress = !!storedAddress && ["street", "number", "postal_code", "neighborhood", "complement", "reference"]
          .every((key) => String(storedAddress[key] || "") === String((normalizedDeliveryAddress as any)?.[key] || ""));
        const sameStoredCoordinates = JSON.stringify(priorOrder.delivery_coordinates || null) === JSON.stringify(normalizedDeliveryCoordinates);
        if (!sameStoredAddress || !sameStoredCoordinates || !priorOrder.delivery_vehicle ||
            priorOrder.delivery_weight_kg == null || priorOrder.delivery_fee == null) {
          return json({ error: "Os dados desta tentativa de entrega não conferem. Inicie um novo checkout." }, 409);
        }
        deliveryQuote = {
          vehicle: priorOrder.delivery_vehicle,
          weightKg: Number(priorOrder.delivery_weight_kg),
          fee: Number(priorOrder.delivery_fee),
          validUntil: "",
          scheduleAt: priorOrder.scheduled_for || null,
          address: normalizedDeliveryAddress!,
          formattedAddress: address,
        };
      } else {
        const { data: quoteAllowed, error: quoteRateError } = await db.rpc("consume_delivery_quote_rate_limit", {
          p_user_id: orderUserId, p_max_requests: 5, p_window_seconds: 60,
        });
        if (quoteRateError) return json({ error: "Limite de cotações temporariamente indisponível." }, 503);
        if (quoteAllowed !== true) return json({ error: "Muitas cotações. Aguarde um minuto." }, 429);
        try {
          const lalamoveEnvironment = await readLalamoveEnvironment(db);
          const lalamoveCredentials = readLalamoveCredentials(lalamoveEnvironment, (name) => Deno.env.get(name));
          deliveryQuote = await calculateServerDelivery({
            items: items.map((item: any) => ({ product_id: String(item.id), quantity: Number(item.qty) })),
            products: (products as any[]).map((product: any) => ({
              id: String(product.id),
              delivery_unit_weight_kg: product.delivery_unit_weight_kg == null ? null : Number(product.delivery_unit_weight_kg),
              delivery_bulky: product.delivery_bulky === true,
              sale_unit: String(salesRulesById.get(String(product.id))?.sale_unit || ""),
            })),
            address: normalizedDeliveryAddress!,
            motoLimitKg: deliveryMotoLimitKg,
            apiKey: lalamoveCredentials.apiKey,
            apiSecret: lalamoveCredentials.apiSecret,
            geocodingApiKey: Deno.env.get("GOOGLE_GEOCODING_API_KEY") || "",
            environment: lalamoveEnvironment,
            scheduleAt: scheduledFor || undefined,
            coordinates: normalizedDeliveryCoordinates,
          });
        } catch (error) {
          const code = error instanceof Error ? error.message : "UNKNOWN";
          if (code === "OUT_OF_SERVICE_AREA") return json({ error: "Endereço localizado, mas a Lalamove não atende esta região.", code: "LALAMOVE_OUT_OF_SERVICE_AREA" }, 422);
          if (code === "ADDRESS_NOT_FOUND") return json({ error: "Endereço não encontrado. Confira a rua, o número e o bairro.", code }, 400);
          if (code === "ADDRESS_OUTSIDE_MANAUS") return json({ error: "Este endereço fica fora de Manaus - AM. Informe um endereço dentro de Manaus.", code }, 422);
          if (code === "GEOCODER_NOT_CONFIGURED") return json({ error: "Serviço de localização não configurado. Falta o Secret GOOGLE_GEOCODING_API_KEY no Supabase.", code }, 503);
          if (code === "GEOCODER_UNAVAILABLE") return json({ error: "Não foi possível localizar o endereço agora. Tente novamente em instantes.", code }, 503);
          if (code === "LALAMOVE_REVERSE_GEOCODE_FAILURE") return json({ error: "A Lalamove não conseguiu validar a rota mesmo com as coordenadas. Tente novamente.", code }, 502);
          if (code === "LALAMOVE_INVALID_SCHEDULE_TIME") return json({ error: "A Lalamove recusou o horário agendado. Tente novamente em instantes.", code }, 502);
          if (code === "LALAMOVE_INVALID_SERVICE_TYPE") return json({ error: "A Lalamove não oferece o tipo de veículo selecionado para esta rota. Tente novamente ou escolha retirada.", code }, 422);
          if (code === "LALAMOVE_INVALID_MARKET") return json({ error: "A Lalamove não reconheceu a região de atendimento desta rota. Confira o endereço.", code }, 422);
          if (code === "LALAMOVE_RATE_LIMIT") return json({ error: "A Lalamove está recebendo muitas cotações. Aguarde um minuto e tente novamente.", code }, 429);
          if (code === "INVALID_ADDRESS") return json({ error: "Informe rua, número e bairro para a entrega.", code }, 400);
          if (code === "SANDBOX_CREDENTIALS_REQUIRED" || code === "PRODUCTION_CREDENTIALS_REQUIRED" || code === "LALAMOVE_ENVIRONMENT_UNAVAILABLE") return json({ error: "Cotação de entrega temporariamente indisponível.", code }, 503);
          console.error("super-worker", { code: "DELIVERY_QUOTE_FAILED", stage: "checkout_quote", reason: code });
          return json({ error: "Não foi possível calcular a taxa de entrega. Tente novamente." }, 502);
        }
      }
    }
    if (deliveryType === "delivery" && (!deliveryQuote ||
        !["MOTO", "CAR"].includes(String(deliveryQuote.vehicle)) ||
        !Number.isFinite(Number(deliveryQuote.weightKg)) || Number(deliveryQuote.weightKg) <= 0 ||
        !Number.isFinite(Number(deliveryQuote.fee)) || Number(deliveryQuote.fee) <= 0 ||
        (String(deliveryQuote.scheduleAt || "") !== String(scheduledFor || "")) ||
        (!priorOrder && (!Number.isFinite(Date.parse(String(deliveryQuote.validUntil || ""))) ||
          Date.parse(String(deliveryQuote.validUntil)) <= Date.now())))) {
      return json({ error: "Não foi possível confirmar uma cotação válida e positiva para esta entrega. Calcule novamente antes de pagar." }, 502);
    }
    const totals = orderTotals(subtotalCents, deliveryQuote?.fee || 0, deliveryType);
    let totalCents = totals.totalCents;
    const deliveryFee = totals.deliveryFee;
    let total = totals.total;
    if (!Number.isFinite(total) || totalCents <= 0 || totalCents > 10000000) return json({ error: "Valor total inválido." }, 400);

    const hashPayload = JSON.stringify({
      user_id: orderUserId,
      customer: {
        name, phone, cpf, email, delivery_type: deliveryType,
        ...(deliveryType === "delivery" ? { delivery_address: normalizedDeliveryAddress, delivery_coordinates: normalizedDeliveryCoordinates } : {}),
      },
      payment_method: paymentMethod,
      items: items.slice().sort((a: any, b: any) => String(a.id).localeCompare(String(b.id))),
      subtotal_cents: subtotalCents,
      notes: String(body?.notes ?? "").trim().slice(0, paymentMethod === "pix" ? 500 : 1000),
    });
    const hashBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hashPayload));
    const checkoutRequestHash = Array.from(new Uint8Array(hashBytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (priorAttempt && String(priorAttempt.request_hash) !== checkoutRequestHash) {
      return json({ error: "Esta chave já foi usada com dados diferentes. Atualize a feira e inicie um novo checkout." }, 409);
    }
    if (priorOrder && paymentMethod === "pix" && String(priorOrder.status || "").toLowerCase() !== "pagamento pendente") {
      return json({
        order: { id: priorOrder.id, status: priorOrder.status, total: priorOrder.total, delivery_fee: priorOrder.delivery_fee, delivery_fee_original: priorOrder.delivery_fee_original, delivery_discount: priorOrder.delivery_discount, promo_code: priorOrder.promo_code, pickupCode },
        paymentId: priorOrder.payment_id,
        paymentStatus: String(priorOrder.status || "").toUpperCase(),
      });
    }

    let asaasBaseUrl = "";
    if (asaasEnabled) {
      try {
        const rawBaseUrl = Deno.env.get("ASAAS_BASE_URL");
        if (!rawBaseUrl || !rawBaseUrl.trim()) return json({ error: "Integração Asaas indisponível." }, 503);
        const configuredBase = new URL(rawBaseUrl);
        if (configuredBase.protocol !== "https:" ||
            !["api.asaas.com", "api-sandbox.asaas.com"].includes(configuredBase.hostname) ||
            configuredBase.pathname !== "/" || configuredBase.search || configuredBase.hash) {
          return json({ error: "Integração Asaas indisponível." }, 503);
        }
        asaasBaseUrl = configuredBase.origin;
      } catch {
        return json({ error: "Integração Asaas indisponível." }, 503);
      }

      if (!priorAttempt) {
        const { data: pendingSameAmount, error: pendingSameAmountError } = await db.from("orders")
          .select("id")
          .eq("user_id", orderUserId)
          .eq("payment_provider", "asaas")
          .eq("status", "Pagamento Pendente")
          .eq("total", total)
          .gte("created_at", new Date(Date.now() - 10 * 60 * 1000).toISOString())
          .limit(1);
        if (pendingSameAmountError) return json({ error: "Não foi possível verificar um Pix Asaas pendente. Tente novamente." }, 503);
        if (pendingSameAmount?.length) {
          return json({ error: "Você já tem um Pix Asaas pendente desse valor. Confira seus pedidos antes de tentar novamente." }, 409);
        }
      }
    }

    let orderId = priorAttempt ? String(priorAttempt.order_id) : `FEIRA-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    if (paymentMethod !== "pix") {
      const orderPayload = {
        id: orderId, user_id: orderUserId, checkout_idempotency_key: checkoutIdempotencyKey, checkout_request_hash: checkoutRequestHash,
        customer_name: name, customer_phone: phone,
        customer_cpf: null, customer_email: email || null, customer_address: address,
        delivery_type: deliveryType,
        ...(deliveryType === "delivery" ? { delivery_address: normalizedDeliveryAddress, delivery_coordinates: normalizedDeliveryCoordinates } : {}),
        payment_method: paymentMethod === "pix_test" ? "Pix de teste (admin)" : paymentMethod === "cash" ? "Dinheiro na retirada" : "Cartão na retirada",
        pickup_code: pickupCode,
        items, subtotal, delivery_fee: deliveryFee, total, status: paymentMethod === "pix_test" ? "Pagamento Pendente" : "Pedido Recebido",
        market_checklist: { items: buildMarketChecklistItems(items), notes: String(body?.notes ?? "").trim().slice(0, 1000) },
      };
      const { data: createdOrderRows, error: insertError } = await db.rpc("create_order_with_rate_limit", { p_order: orderPayload });
      if (insertError) {
        if (isOrderRateLimitError(insertError)) {
          return json({ error: "Limite de 5 pedidos em 10 minutos atingido. Aguarde antes de tentar novamente." }, 429);
        }
        console.error("super-worker", { code: "DB_ERROR", stage: "insert_order_non_pix" });
        return json({ error: "Não foi possível registrar o pedido." }, 500);
      }
      const createdOrder = Array.isArray(createdOrderRows) ? createdOrderRows[0] : createdOrderRows;
      if (!createdOrder) {
        console.error("super-worker", { code: "DB_ERROR", stage: "read_created_order_non_pix" });
        return json({ error: "Não foi possível registrar o pedido." }, 500);
      }
      orderId = String(createdOrder.order_id);
      total = Number(createdOrder.order_total);
      totalCents = Math.round(total * 100);
      if (!Number.isFinite(total) || !Number.isSafeInteger(totalCents) || totalCents <= 0) {
        await db.from("orders").update({ status: "Cancelada" }).eq("id", orderId).eq("user_id", orderUserId);
        return json({ error: "Não foi possível confirmar o total final do pedido." }, 500);
      }
      if (deliveryType === "delivery" || paymentMethod === "pix_test") {
        const orderUpdate: Record<string, unknown> = {};
        if (deliveryType === "delivery") Object.assign(orderUpdate, {
          delivery_address: normalizedDeliveryAddress,
          delivery_coordinates: normalizedDeliveryCoordinates,
          delivery_vehicle: deliveryQuote?.vehicle,
          delivery_weight_kg: deliveryQuote?.weightKg,
          scheduled_for: scheduledFor,
        });
        if (paymentMethod === "pix_test") Object.assign(orderUpdate, {
          is_test_order: true,
          status: "Pagamento Confirmado",
        });
        const { error: metadataError } = await db.from("orders").update(orderUpdate)
          .eq("id", orderId).eq("user_id", orderUserId);
        if (metadataError) {
          await db.from("orders").update({ status: "Cancelada" }).eq("id", orderId).eq("user_id", orderUserId);
          console.error("super-worker", { code: "DB_ERROR", stage: "save_delivery_order_metadata" });
          return json({ error: "Não foi possível salvar os dados da entrega. O pedido foi cancelado." }, 500);
        }
      }
      const { data: savedOrderRow, error: savedOrderReadError } = await db.from("orders")
        .select("pickup_code,status,total")
        .eq("id", orderId).eq("user_id", orderUserId).maybeSingle();
      if (savedOrderReadError || !savedOrderRow) return json({ error: "Não foi possível recuperar o pedido registrado." }, 500);
      const savedOrder = {
        id: orderId,
        status: savedOrderRow.status,
        total: savedOrderRow.total,
        pickupCode: savedOrderRow.pickup_code || null,
      };
      return json({ order: savedOrder, id: savedOrder.id, paymentStatus: savedOrder.status });
    }
    // Save the order before creating the Pix payment so a provider/database failure
    // cannot leave a payment with no corresponding order record.
    const draftOrder = {
      id: orderId, user_id: orderUserId, checkout_idempotency_key: checkoutIdempotencyKey, checkout_request_hash: checkoutRequestHash,
      customer_name: name, customer_phone: phone,
      customer_cpf: cpf, customer_email: email || null, customer_address: address,
      delivery_type: deliveryType, pickup_code: pickupCode, payment_method: "Asaas Pix", payment_provider: "asaas",
      ...(deliveryType === "delivery" ? { delivery_address: normalizedDeliveryAddress, delivery_coordinates: normalizedDeliveryCoordinates } : {}),
      items, subtotal, delivery_fee: deliveryFee, total, status: "Pagamento Pendente",
      market_checklist: { items: buildMarketChecklistItems(items), notes: String(body?.notes ?? "").trim().slice(0, 500) },
    };
    const { data: draftOrderRows, error: draftError } = await db.rpc("create_order_with_rate_limit", { p_order: draftOrder });
    if (draftError) {
      if (isOrderRateLimitError(draftError)) {
        return json({ error: "Limite de 5 pedidos em 10 minutos atingido. Aguarde antes de tentar novamente." }, 429);
      }
      console.error("super-worker", { code: "DB_ERROR", stage: "insert_order_pix_draft" });
      return json({ error: "Não foi possível registrar o pedido. Nenhum Pix foi criado." }, 500);
    }
    const createdDraftOrder = Array.isArray(draftOrderRows) ? draftOrderRows[0] : draftOrderRows;
    if (!createdDraftOrder?.order_id) return json({ error: "Não foi possível recuperar o pedido registrado." }, 500);
    orderId = String(createdDraftOrder.order_id);
    total = Number(createdDraftOrder.order_total);
    totalCents = Math.round(total * 100);
    if (!Number.isFinite(total) || !Number.isSafeInteger(totalCents) || totalCents <= 0) {
      await db.from("orders").update({ status: "Cancelada" }).eq("id", orderId).eq("user_id", orderUserId);
      return json({ error: "Não foi possível confirmar o total final do pedido. Nenhum Pix foi criado." }, 500);
    }
    if (deliveryType === "delivery") {
      const { error: deliveryMetadataError } = await db.from("orders").update({
        delivery_address: normalizedDeliveryAddress,
        delivery_coordinates: normalizedDeliveryCoordinates,
        delivery_vehicle: deliveryQuote?.vehicle,
        delivery_weight_kg: deliveryQuote?.weightKg,
        scheduled_for: scheduledFor,
      }).eq("id", orderId).eq("user_id", orderUserId).eq("status", "Pagamento Pendente");
      if (deliveryMetadataError) {
        await db.from("orders").update({ status: "Cancelada" }).eq("id", orderId).eq("status", "Pagamento Pendente");
        console.error("super-worker", { code: "DB_ERROR", stage: "save_delivery_metadata_pix" });
        return json({ error: "Não foi possível salvar os dados da entrega. O pedido foi cancelado; nenhum Pix foi criado." }, 500);
      }
    }
    const { data: storedPixOrder, error: storedPixOrderError } = await db.from("orders")
      .select("id,status,total,payment_id,pix_qr_code,pix_qr_code_base64,pickup_code,payment_provider,payment_method")
      .eq("id", orderId).eq("user_id", orderUserId).maybeSingle();
    if (storedPixOrderError || !storedPixOrder) return json({ error: "Não foi possível recuperar o pedido registrado." }, 500);
    pickupCode = storedPixOrder.pickup_code || null;
    if (String(storedPixOrder.status || "").toLowerCase() === "cancelada") {
      return json({ error: "Este pedido desta tentativa já foi cancelado. Confira Meus pedidos antes de iniciar outro checkout." }, 409);
    }
    if (storedPixOrder.pix_qr_code) {
      return json({
        order: { id: storedPixOrder.id, status: storedPixOrder.status, total: storedPixOrder.total, pickupCode },
        paymentId: storedPixOrder.payment_id,
        qrCode: storedPixOrder.pix_qr_code,
        qrCodeBase64: storedPixOrder.pix_qr_code_base64,
        paymentStatus: String(storedPixOrder.status || "").toLowerCase() === "pagamento confirmado" ? "CONFIRMED" : "PENDING",
      });
    }
    const { data: paymentClaimRows, error: paymentClaimError } = await db.rpc("claim_checkout_payment", {
      p_idempotency_key: checkoutIdempotencyKey,
      p_user_id: orderUserId,
    });
    const paymentClaim = Array.isArray(paymentClaimRows) ? paymentClaimRows[0] : paymentClaimRows;
    if (paymentClaimError) return json({ error: "Não foi possível reservar a preparação do Pix. Tente novamente." }, 503);
    if (!paymentClaim?.claimed) {
      return json({ error: "Este Pix já está sendo preparado. Aguarde alguns instantes e tente novamente; nenhum novo pedido foi criado." }, 409);
    }

    if (asaasEnabled) {
      asaasFailureContext = {
        db, orderId, total, baseUrl: "", paymentId: "", customerId: "",
        paymentRequestStarted: false, paymentRequestResolved: false,
      };
    }

    if (asaasEnabled) {
      const cancelPendingOrder = async () => {
        const { data: cancelledOrder, error } = await db.from("orders")
          .update({ status: "Cancelada" })
          .eq("id", orderId).eq("payment_provider", "asaas").eq("status", "Pagamento Pendente")
          .select("id").maybeSingle();
        if (error || !cancelledOrder) {
          console.error("super-worker", { code: "DB_ERROR", stage: "cancel_order" });
          throw new Error("Não foi possível confirmar o cancelamento do pedido Asaas.");
        }
        console.info("Resultado do cancelamento do pedido Asaas:", {
          stage: "cancel_order",
          cancel_result: "confirmed",
        });
        return true;
      };

      if (asaasFailureContext) asaasFailureContext.baseUrl = asaasBaseUrl;
      const asaasHeaders = { access_token: asaasApiKey, "Content-Type": "application/json", Accept: "application/json" };
      const deleteAsaasPayment = async (paymentId: string): Promise<boolean> => {
        let response: Response;
        try {
          response = await fetch(asaasBaseUrl + "/v3/payments/" + encodeURIComponent(paymentId), {
            method: "DELETE", headers: asaasHeaders,
          });
        } catch {
          console.error("super-worker", { code: "PROVIDER_DELETE_INCONCLUSIVE", stage: "delete_payment" });
          throw new Error("Não foi possível confirmar a exclusão da cobrança Asaas.");
        }
        if (response.ok) {
          console.info("Resultado da exclusão da cobrança Asaas:", {
            stage: "delete_payment",
            http_status: response.status,
            charge_id_present: true,
            delete_result: "confirmed",
          });
          return true;
        }
        console.error("super-worker", { code: "PROVIDER_DELETE_FAILED", stage: "delete_payment" });
        throw new Error("Não foi possível confirmar a exclusão da cobrança Asaas.");
      };
      const { data: profile, error: profileReadError } = await db.from("customer_profiles")
        .select("asaas_customer_id").eq("user_id", orderUserId).maybeSingle();
      if (profileReadError) {
        await cancelPendingOrder();
        console.error("super-worker", { code: "DB_ERROR", stage: "read_asaas_customer_link" });
        return json({ error: "Não foi possível preparar o cliente Asaas. O pedido foi cancelado." }, 500);
      }

      let asaasCustomerId = "";
      const storedCustomerId = String(profile?.asaas_customer_id || "").trim();
      if (storedCustomerId) {
        let storedCustomerResponse: Response;
        try {
          storedCustomerResponse = await fetch(asaasBaseUrl + "/v3/customers/" + encodeURIComponent(storedCustomerId), {
            method: "GET", headers: asaasHeaders,
          });
        } catch {
          await cancelPendingOrder();
          return json({ error: "Não foi possível verificar o cliente Asaas. O pedido foi cancelado." }, 502);
        }
        if (storedCustomerResponse.ok) {
          const storedCustomer = await storedCustomerResponse.json().catch(() => ({}));
          if (String(storedCustomer?.id || "") === storedCustomerId &&
              String(storedCustomer?.cpfCnpj || "").replace(/\D/g, "") === cpf) {
            // The stored ID is verified against the Asaas record; never trust the client-writable column by itself.
            asaasCustomerId = storedCustomerId;
          }
        } else if (storedCustomerResponse.status !== 404) {
          await cancelPendingOrder();
          console.error("super-worker", { code: "PROVIDER_CUSTOMER_INVALID", stage: "validate_stored_customer" });
          return json({ error: "Não foi possível verificar o cliente Asaas. O pedido foi cancelado." }, 502);
        }
      }

      if (!asaasCustomerId) {
        const customerSearchUrl = new URL(asaasBaseUrl + "/v3/customers");
        customerSearchUrl.searchParams.set("cpfCnpj", cpf);
        customerSearchUrl.searchParams.set("limit", "100");
        let customerSearchResponse: Response;
        try {
          customerSearchResponse = await fetch(customerSearchUrl, { method: "GET", headers: asaasHeaders });
        } catch {
          await cancelPendingOrder();
          return json({ error: "Não foi possível localizar o cliente Asaas. O pedido foi cancelado." }, 502);
        }
        if (!customerSearchResponse.ok) {
          await cancelPendingOrder();
          console.error("super-worker", { code: "PROVIDER_CUSTOMER_LOOKUP_FAILED", stage: "search_customer" });
          return json({ error: "Não foi possível localizar o cliente Asaas. O pedido foi cancelado." }, 502);
        }
        const customerSearch = await customerSearchResponse.json().catch(() => ({}));
        const matchingCustomer = Array.isArray(customerSearch?.data)
          ? customerSearch.data.find((candidate: any) =>
              String(candidate?.id || "") &&
              String(candidate?.cpfCnpj || "").replace(/\D/g, "") === cpf)
          : null;
        if (matchingCustomer?.id) {
          asaasCustomerId = String(matchingCustomer.id);
        } else {
          const mobilePhoneDigits = phone.replace(/\D/g, "");
          const mobilePhone = mobilePhoneDigits.length > 11 && mobilePhoneDigits.startsWith("55")
            ? mobilePhoneDigits.slice(2)
            : mobilePhoneDigits;
          let createCustomerResponse: Response;
          try {
            createCustomerResponse = await fetch(asaasBaseUrl + "/v3/customers", {
              method: "POST",
              headers: asaasHeaders,
              body: JSON.stringify({
                name,
                cpfCnpj: cpf,
                ...(email ? { email } : {}),
                mobilePhone,
                externalReference: orderUserId,
                notificationDisabled: true,
              }),
            });
          } catch {
            await cancelPendingOrder();
            return json({ error: "Não foi possível cadastrar o cliente Asaas. O pedido foi cancelado." }, 502);
          }
          const createdCustomer = await createCustomerResponse.json().catch(() => ({}));
          if (!createCustomerResponse.ok || !createdCustomer?.id) {
            await cancelPendingOrder();
            console.error("super-worker", { code: "PROVIDER_CUSTOMER_CREATE_FAILED", stage: "create_customer" });
            return json({ error: "Não foi possível cadastrar o cliente Asaas. O pedido foi cancelado." }, 502);
          }
          asaasCustomerId = String(createdCustomer.id);
        }
      }

      if (asaasFailureContext) asaasFailureContext.customerId = asaasCustomerId;
      const { data: savedProfile, error: profileSaveError } = await db.from("customer_profiles")
        .upsert({ user_id: orderUserId, asaas_customer_id: asaasCustomerId, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
        .select("user_id").maybeSingle();
      if (profileSaveError || !savedProfile) {
        await cancelPendingOrder();
        console.error("super-worker", { code: "DB_ERROR", stage: "save_customer_link" });
        return json({ error: "Não foi possível salvar o vínculo do cliente Asaas. O pedido foi cancelado." }, 500);
      }

      const paymentPayload = {
        customer: asaasCustomerId,
        billingType: "PIX",
        value: Number(total.toFixed(2)),
        dueDate: nextManausDueDate(),
        description: `Feira On Delivery - Pedido ${orderId}`,
        externalReference: orderId,
      };
      let createPaymentResponse: Response;
      if (asaasFailureContext) asaasFailureContext.paymentRequestStarted = true;
      // If reconciliation stays inconclusive, keep the order as "Pagamento Pendente" for manual review; do not retry payment blindly.
      const reconcileCreatedPayment = async (): Promise<any | null> => {
        const reconcileUrl = new URL(asaasBaseUrl + "/v3/payments");
        reconcileUrl.searchParams.set("externalReference", orderId);
        reconcileUrl.searchParams.set("limit", "100");
        const reconcileResponse = await fetch(reconcileUrl, { method: "GET", headers: asaasHeaders });
        if (!reconcileResponse.ok) throw new Error("ASAAS_RECONCILIATION_UNAVAILABLE");
        const reconcileData = await reconcileResponse.json().catch(() => null);
        if (!reconcileData || !Array.isArray(reconcileData?.data)) throw new Error("ASAAS_RECONCILIATION_INVALID");
        return reconcileData.data.find((candidate: any) =>
          String(candidate?.externalReference || "") === orderId &&
          String(candidate?.billingType || "").toUpperCase() === "PIX" &&
          String(candidate?.customer || "") === asaasCustomerId &&
          Math.round(Number(candidate?.value) * 100) === Math.round(total * 100)) || null;
      };
      try {
        const previouslyCreatedPayment = await reconcileCreatedPayment();
        if (previouslyCreatedPayment?.id) {
          createPaymentResponse = new Response(JSON.stringify(previouslyCreatedPayment), { status: 200 });
        } else {
          createPaymentResponse = await fetch(asaasBaseUrl + "/v3/payments", {
            method: "POST",
            headers: asaasHeaders,
            body: JSON.stringify(paymentPayload),
          });
        }
        if (createPaymentResponse.status >= 400 && createPaymentResponse.status < 500) {
          // A 4xx response is a definitive rejection; the order may be cancelled below.
          if (asaasFailureContext) asaasFailureContext.paymentRequestResolved = true;
        } else if (!createPaymentResponse.ok) {
          // A 5xx or other non-definitive response may follow a successful charge creation.
          const recoveredPayment = await reconcileCreatedPayment();
          if (recoveredPayment?.id) {
            createPaymentResponse = new Response(JSON.stringify(recoveredPayment), { status: 200 });
          } else {
            await db.from("checkout_idempotency").update({ payment_lock_until: null })
              .eq("idempotency_key", checkoutIdempotencyKey).eq("user_id", orderUserId);
            console.error("super-worker", { code: "PAYMENT_CREATE_INCONCLUSIVE", stage: "create_payment" });
            return json({ error: "Não foi possível confirmar se a cobrança foi criada. O pedido permanece pendente para nova tentativa de reconciliação." }, 503);
          }
        }
      } catch {
        // Network errors/timeouts are ambiguous. Never cancel until reconciliation succeeds.
        const recoveredPayment = await reconcileCreatedPayment();
        if (recoveredPayment?.id) {
          createPaymentResponse = new Response(JSON.stringify(recoveredPayment), { status: 200 });
        } else {
          await db.from("checkout_idempotency").update({ payment_lock_until: null })
            .eq("idempotency_key", checkoutIdempotencyKey).eq("user_id", orderUserId);
          console.error("super-worker", { code: "PAYMENT_RECONCILIATION_FAILED", stage: "reconcile_payment" });
          return json({ error: "Não foi possível confirmar se a cobrança foi criada. O pedido permanece pendente para nova tentativa de reconciliação." }, 503);
        }
      }

      const createPaymentResponseText = await createPaymentResponse.text().catch(() => "");
      let asaasPayment: any = {};
      let asaasResponseJsonValid = false;
      try {
        if (createPaymentResponseText) {
          asaasPayment = JSON.parse(createPaymentResponseText);
          asaasResponseJsonValid = true;
        }
      } catch {
        asaasPayment = {};
      }
      if (createPaymentResponse.ok && !asaasPayment?.id) {
        throw new Error("Resposta inconclusiva ao criar cobrança Asaas.");
      }
      if (asaasFailureContext && asaasPayment?.id) {
        asaasFailureContext.paymentId = String(asaasPayment.id);
        asaasFailureContext.paymentRequestResolved = true;
      }
      if (!createPaymentResponse.ok || !asaasPayment?.id ||
          String(asaasPayment?.externalReference || "") !== orderId ||
          String(asaasPayment?.billingType || "").toUpperCase() !== "PIX" ||
          String(asaasPayment?.customer || "") !== asaasCustomerId ||
          !Number.isFinite(Number(asaasPayment?.value)) ||
          Math.round(Number(asaasPayment.value) * 100) !== Math.round(total * 100)) {
        const firstProviderError = Array.isArray(asaasPayment?.errors) ? asaasPayment.errors[0] : null;
        const rawProviderMessage = firstProviderError?.description ??
          firstProviderError?.message ?? asaasPayment?.message ?? asaasPayment?.description;
        const safeTechnicalWords = new Set([
          "invalid", "error", "request", "customer", "payment", "billingtype", "pix", "value",
          "amount", "duedate", "externalreference", "required", "missing", "field", "format",
          "not", "found", "exists", "already", "registered", "unsupported", "validation",
          "minimum", "maximum", "greater", "less", "than", "zero", "limit", "exceeded",
          "permission", "denied", "unauthorized", "account", "document", "cpf", "cnpj",
          "email", "phone", "date", "description", "reference", "type", "status", "code",
          "data", "cannot", "must", "be", "provided", "is", "are", "failed", "duplicate",
          "conflict", "unique", "wallet", "insufficient", "funds", "bank", "name", "address",
          "tax", "id", "total", "due", "valid", "empty", "null", "unknown", "no", "unavailable",
          "please", "check", "does", "match", "mismatch", "incorrect", "allowed", "only",
          "accepted", "length", "too", "long", "short", "parameter", "parameters", "operation",
          "positive", "negative", "invalid_action", "invalid_field", "invalid_value",
          "missing_field", "duplicate_payment", "already_exists", "not_found", "bad_request",
          "internal_error", "customer_not_found", "payment_not_found", "payment_method",
          "due_date", "billing_type", "unauthorized_access", "not_allowed",
        ]);
        const providerErrorMessage = typeof rawProviderMessage === "string"
          ? rawProviderMessage
              .split(/[^A-Za-z_]+/)
              .filter((word) => safeTechnicalWords.has(word.toLowerCase()))
              .join(" ")
              .slice(0, 240)
              .trim()
          : "";
        if (createPaymentResponse.status >= 400 && createPaymentResponse.status < 500) {
          const diagnostic: Record<string, unknown> = {
            stage: "create_payment",
            http_status: createPaymentResponse.status,
          };
          if (asaasResponseJsonValid && Array.isArray(asaasPayment?.errors)) {
            diagnostic.errors = asaasPayment.errors.map((item: any) => ({
              code: sanitizeAsaasLogValue(item?.code),
              description: sanitizeAsaasLogValue(item?.description),
            }));
          }
          console.error("super-worker", { code: "PROVIDER_CREATE_FAILED", stage: "create_payment" });
        } else {
          console.error("super-worker", { code: "PROVIDER_CREATE_FAILED", stage: "create_payment" });
        }
        if (asaasPayment?.id) {
          const deleted = await deleteAsaasPayment(String(asaasPayment.id));
          if (!deleted) {
            return json({ error: "Não foi possível confirmar a remoção da cobrança. O pedido permanece pendente para revisão; não tente pagar novamente." }, 502);
          }
        }
        await cancelPendingOrder();
        return json({ error: "Não foi possível criar a cobrança Pix Asaas. O pedido foi cancelado." }, 502);
      }

      const asaasPaymentId = String(asaasPayment.id);
      if (asaasFailureContext) asaasFailureContext.paymentId = asaasPaymentId;
      const { data: linkedAsaasOrder, error: paymentLinkError } = await db.from("orders")
        .update({ payment_id: asaasPaymentId, payment_provider: "asaas", payment_method: "Asaas Pix" })
        .eq("id", orderId).eq("payment_provider", "asaas").eq("status", "Pagamento Pendente")
        .select("id").maybeSingle();
      if (paymentLinkError || !linkedAsaasOrder) {
        await db.from("checkout_idempotency").update({ payment_lock_until: null })
          .eq("idempotency_key", checkoutIdempotencyKey).eq("user_id", orderUserId);
        console.error("super-worker", { code: "DB_ERROR", stage: "link_payment_to_order" });
        return json({ error: "A cobrança foi criada, mas ainda não foi possível vinculá-la. O pedido permanece pendente; tente novamente para recuperar o mesmo Pix." }, 503);
      }

      let qrResponse: Response;
      try {
        qrResponse = await fetch(asaasBaseUrl + "/v3/payments/" + encodeURIComponent(asaasPaymentId) + "/pixQrCode", {
          method: "GET", headers: asaasHeaders,
        });
      } catch {
        qrResponse = new Response(null, { status: 502 });
      }
      const pixQr = await qrResponse.json().catch(() => ({}));
      const qrCode = String(pixQr?.payload || "");
      const qrCodeBase64 = String(pixQr?.encodedImage || "");
      if (!qrResponse.ok || !qrCode || !qrCodeBase64) {
        await db.from("checkout_idempotency").update({ payment_lock_until: null })
          .eq("idempotency_key", checkoutIdempotencyKey).eq("user_id", orderUserId);
        console.error("super-worker", { code: "PROVIDER_QR_UNAVAILABLE", stage: "read_pix_qr" });
        return json({ error: "O Pix foi criado, mas o QR Code ainda não está disponível. O pedido permanece pendente; tente novamente para recuperar a mesma cobrança." }, 503);
      }

      const { data: savedAsaasOrder, error: saveAsaasQrError } = await db.from("orders")
        .update({ pix_qr_code: qrCode, pix_qr_code_base64: qrCodeBase64 })
        .eq("id", orderId).eq("payment_provider", "asaas").eq("status", "Pagamento Pendente")
        .select("id,status,total,delivery_fee,delivery_fee_original,delivery_discount,promo_code").maybeSingle();
      if (saveAsaasQrError || !savedAsaasOrder) {
        await db.from("checkout_idempotency").update({ payment_lock_until: null })
          .eq("idempotency_key", checkoutIdempotencyKey).eq("user_id", orderUserId);
        console.error("super-worker", { code: "DB_ERROR", stage: "save_pix_qr" });
        return json({ error: "O Pix foi criado, mas não foi possível salvar o QR Code. O pedido permanece pendente; tente novamente para recuperar a mesma cobrança." }, 503);
      }

      await db.from("checkout_idempotency").update({ payment_lock_until: null })
        .eq("idempotency_key", checkoutIdempotencyKey).eq("user_id", orderUserId);
      return json({
        order: { ...savedAsaasOrder, pickupCode },
        paymentId: asaasPaymentId,
        qrCode,
        qrCodeBase64,
        paymentStatus: String(asaasPayment.status || "PENDING"),
      });
    }

    return json({ error: "Pagamento Pix disponível somente pelo Asaas." }, 503);
  } catch (error) {
    if (asaasFailureContext) {
      const context = asaasFailureContext;
      const { data: currentOrder, error: orderReadError } = await context.db.from("orders")
        .select("id,status,payment_id").eq("id", context.orderId).eq("payment_provider", "asaas").maybeSingle();
      if (orderReadError || !currentOrder) {
        console.error("super-worker", { code: "RECONCILIATION_READ_FAILED", stage: "reconcile_order" });
        return json({ error: "O processamento falhou e não foi possível confirmar o estado do pedido. Contate a loja." }, 500);
      }
      if (String(currentOrder.status || "") !== "Pagamento Pendente") {
        console.error("super-worker", { code: "RECONCILIATION_STATE_PRESERVED", stage: "reconcile_order_state" });
        return json({ error: "O processamento foi interrompido e o estado atual do pedido foi preservado. Consulte seus pedidos ou contate a loja." }, 500);
      }

      const apiKey = Deno.env.get("ASAAS_API_KEY") || "";
      if (context.paymentId) {
        if (!apiKey || !context.baseUrl) {
          console.error("super-worker", { code: "PAYMENT_RECONCILIATION_FAILED", stage: "reconcile_payment" });
          return json({ error: "Não foi possível confirmar a limpeza da cobrança. O pedido permanece pendente para revisão; não tente pagar novamente." }, 500);
        }
        try {
          const deleteResponse = await fetch(context.baseUrl + "/v3/payments/" + encodeURIComponent(context.paymentId), {
            method: "DELETE",
            headers: { access_token: apiKey, Accept: "application/json" },
          });
          if (!deleteResponse.ok) {
            console.error("super-worker", { code: "PROVIDER_DELETE_FAILED", stage: "reconcile_delete_payment" });
            return json({ error: "Não foi possível confirmar a limpeza da cobrança. O pedido permanece pendente para revisão; não tente pagar novamente." }, 500);
          }
          console.info("Resultado da exclusão na reconciliação Asaas:", {
            stage: "reconcile_delete_payment",
            http_status: deleteResponse.status,
            charge_id_present: true,
            delete_result: "confirmed",
          });
        } catch {
          console.error("super-worker", { code: "PROVIDER_DELETE_INCONCLUSIVE", stage: "reconcile_delete_payment" });
          return json({ error: "Não foi possível confirmar a limpeza da cobrança. O pedido permanece pendente para revisão; não tente pagar novamente." }, 500);
        }
      } else if (context.paymentRequestStarted && !context.paymentRequestResolved) {
        // The create-payment outcome is ambiguous. Do not cancel without finding and
        // safely deleting the charge, because the provider may have accepted the POST.
        if (!apiKey || !context.baseUrl) {
          return json({ error: "Não foi possível reconciliar a cobrança. O pedido permanece pendente para revisão; não tente pagar novamente." }, 500);
        }
        try {
          const lookupUrl = new URL(context.baseUrl + "/v3/payments");
          lookupUrl.searchParams.set("externalReference", context.orderId);
          lookupUrl.searchParams.set("limit", "100");
          const lookupResponse = await fetch(lookupUrl, {
            method: "GET", headers: { access_token: apiKey, Accept: "application/json" },
          });
          if (!lookupResponse.ok) {
            console.error("super-worker", { code: "PROVIDER_LOOKUP_FAILED", stage: "reconcile_lookup_payment" });
            return json({ error: "Não foi possível reconciliar a cobrança. O pedido permanece pendente para revisão; não tente pagar novamente." }, 500);
          }
          const lookupData = await lookupResponse.json().catch(() => ({}));
          const candidate = Array.isArray(lookupData?.data) ? lookupData.data.find((item: any) =>
            String(item?.externalReference || "") === context.orderId &&
            String(item?.billingType || "").toUpperCase() === "PIX" &&
            Math.round(Number(item?.value) * 100) === Math.round(context.total * 100) &&
            (!context.customerId || String(item?.customer || "") === context.customerId)
          ) : null;
          if (!candidate?.id) {
            console.error("super-worker", { code: "PAYMENT_RECONCILIATION_REQUIRED", stage: "reconcile_payment" });
            return json({ error: "Não foi possível confirmar se a cobrança foi criada. O pedido permanece pendente para revisão; não tente pagar novamente." }, 500);
          }
          const deleteResponse = await fetch(context.baseUrl + "/v3/payments/" + encodeURIComponent(String(candidate.id)), {
            method: "DELETE", headers: { access_token: apiKey, Accept: "application/json" },
          });
          if (!deleteResponse.ok) {
            console.error("super-worker", { code: "PROVIDER_DELETE_FAILED", stage: "reconcile_delete_payment" });
            return json({ error: "Não foi possível confirmar a limpeza da cobrança. O pedido permanece pendente para revisão; não tente pagar novamente." }, 500);
          }
          console.info("Resultado da exclusão da cobrança reconciliada Asaas:", {
            stage: "reconcile_delete_payment",
            http_status: deleteResponse.status,
            charge_id_present: true,
            delete_result: "confirmed",
          });
        } catch {
          console.error("super-worker", { code: "PROVIDER_DELETE_INCONCLUSIVE", stage: "reconcile_delete_payment" });
          return json({ error: "Não foi possível reconciliar a cobrança. O pedido permanece pendente para revisão; não tente pagar novamente." }, 500);
        }
      }

      const { data: cancelledOrder, error: cancelError } = await context.db.from("orders")
        .update({ status: "Cancelada" })
        .eq("id", context.orderId).eq("payment_provider", "asaas").eq("status", "Pagamento Pendente")
        .select("id").maybeSingle();
      if (cancelError || !cancelledOrder) {
        console.error("super-worker", { code: "DB_ERROR", stage: "reconcile_cancel_order" });
        return json({ error: "Não foi possível confirmar o cancelamento do pedido. Contate a loja para revisão." }, 500);
      }
      console.info("Resultado do cancelamento do pedido na reconciliação Asaas:", {
        stage: "reconcile_cancel_order",
        cancel_result: "confirmed",
      });
      return json({
        error: context.paymentId || context.paymentRequestStarted
          ? "O processamento falhou. A cobrança foi removida e o pedido foi cancelado."
          : "O processamento falhou. O pedido foi cancelado.",
      }, 500);
    }
    console.error("super-worker", { code: "INTERNAL_ERROR", stage: "request_handler" });
    return json({ error: "Erro interno ao processar o pedido. Tente novamente." }, 500);
  }
});
