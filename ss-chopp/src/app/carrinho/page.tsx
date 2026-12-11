"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getProductById } from "@/data/products";
import { useCart, formatPrice } from "@/lib/cart-context";
import { useLocation } from "@/lib/location-context";
import { PEDIDOS_URL, VISITAS_URL, SITE_CART_URL } from "@/lib/tabela";

// Número de WhatsApp agora vem do painel (KegControl → Preços do Site), via
// useLocation().whatsappNumber — com fallback embutido no contexto.

// Chopeira tem duas opções físicas — o cliente escolhe uma vez pro pedido
// inteiro (o kit de praticamente todo produto inclui uma chopeira).
const CHOPEIRA_VARIANTS = [
  { value: "eletrica", label: "Elétrica" },
  { value: "gelo", label: "De gelo" },
];

// Forma de pagamento — o cliente escolhe no carrinho pra já chegar "mastigado"
// no WhatsApp (a SS-Chopp não precisa perguntar depois). Combina na venda com
// e sem chopeira; é obrigatório pra finalizar (igual à chopeira).
const PAYMENT_METHODS = [
  { value: "pix", label: "Pix" },
  { value: "dinheiro", label: "Dinheiro" },
  { value: "credito", label: "Cartão de crédito" },
  { value: "debito", label: "Cartão de débito" },
];

type DeliveryMethod = "entrega" | "retirada";

function validateCPF(cpf: string): boolean {
  const cleaned = cpf.replace(/\D/g, "");
  if (cleaned.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cleaned)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += parseInt(cleaned[i]) * (10 - i);
  }
  let digit1 = 11 - (sum % 11);
  digit1 = digit1 > 9 ? 0 : digit1;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += parseInt(cleaned[i]) * (11 - i);
  }
  let digit2 = 11 - (sum % 11);
  digit2 = digit2 > 9 ? 0 : digit2;

  return cleaned[9] === String(digit1) && cleaned[10] === String(digit2);
}

function validateCNPJ(cnpj: string): boolean {
  const cleaned = cnpj.replace(/\D/g, "");
  if (cleaned.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(cleaned)) return false;

  let sum = 0;
  let multiplier = 5;
  for (let i = 0; i < 12; i++) {
    sum += parseInt(cleaned[i]) * multiplier;
    multiplier = multiplier === 2 ? 9 : multiplier - 1;
  }
  let digit1 = 11 - (sum % 11);
  digit1 = digit1 > 9 ? 0 : digit1;

  sum = 0;
  multiplier = 6;
  for (let i = 0; i < 13; i++) {
    sum += parseInt(cleaned[i]) * multiplier;
    multiplier = multiplier === 2 ? 9 : multiplier - 1;
  }
  let digit2 = 11 - (sum % 11);
  digit2 = digit2 > 9 ? 0 : digit2;

  return cleaned[12] === String(digit1) && cleaned[13] === String(digit2);
}

function isValidCPFOrCNPJ(value: string): boolean {
  return validateCPF(value) || validateCNPJ(value);
}

// Datas especiais (Natal e Ano Novo): 24, 25, 30 e 31 de dezembro. Nessas datas
// os valores NÃO são os da tabela — ficam "a combinar" com a equipe. `dataEvento`
// vem do <input type="date"> no formato YYYY-MM-DD.
// Hoje vazio (24/25/30/31 estão esgotadas); mecanismo mantido p/ reuso futuro:
// adicione MMDD aqui para uma data voltar como "valores a combinar".
const DATAS_A_COMBINAR = new Set<number>(); // MMDD (dezembro)
// Datas ESGOTADAS (12, 13, 24, 25, 30 e 31/12): não aceitam pedido novo. Para reabrir, é só
// remover o MMDD daqui (e do agente: kegcontrol/src/server/services/agent.ts).
// Esgotada tem precedência sobre "a combinar" (por isso não repita datas acima).
const DATAS_ESGOTADAS = new Set([1212, 1213, 1224, 1225, 1230, 1231]); // MMDD (dezembro)
// "12, 13, 24, 25, 30 e 31" — gerado do set (todas são dezembro), nunca defasa.
function esgotadasLabel(): string {
  const dias = [...DATAS_ESGOTADAS].sort((a, b) => a - b).map((n) => String(n % 100));
  return dias.length > 1 ? `${dias.slice(0, -1).join(", ")} e ${dias[dias.length - 1]}` : dias.join("");
}
function isDataEsgotada(dataEvento: string): boolean {
  if (!dataEvento) return false;
  const [, m, d] = dataEvento.split("-").map(Number);
  return DATAS_ESGOTADAS.has((m || 0) * 100 + (d || 0));
}
function isDataACombinar(dataEvento: string): boolean {
  if (!dataEvento) return false;
  const [, m, d] = dataEvento.split("-").map(Number);
  return DATAS_A_COMBINAR.has((m || 0) * 100 + (d || 0));
}
const A_COMBINAR = "A combinar";

export default function CarrinhoPage() {
  const {
    items,
    addItem,
    updateQuantity,
    removeItem,
    subtotal,
    deliveryFee,
    total,
    minimumOrder,
    meetsMinimum,
    pricesReady,
    clearCart,
    unitPrice,
    chopeiraType,
    setChopeiraType,
    hasChopeira,
  } = useCart();
  const { zone, phone, setPhone, whatsappNumber, savingsOf, pricingStatus } = useLocation();
  const [sent, setSent] = useState(false);
  const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethod>("entrega");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [telefone, setTelefone] = useState(phone);
  const [address, setAddress] = useState({
    nome: "",
    email: "",
    rua: "",
    numero: "",
    bairro: "",
    complemento: "",
    cpfCnpj: "",
    dataEvento: "",
    horarioEvento: "",
    temEscada: "" as "" | "sim" | "nao",
    tipoLocal: "" as "" | "casa" | "salao",
  });

  // já que o cliente escolheu o bairro na entrada, joga ele no endereço
  useEffect(() => {
    if (zone && !address.bairro) setAddress((a) => ({ ...a, bairro: zone.name }));
  }, [zone, address.bairro]);

  // Telefone salvo no modal do bairro chega depois do 1º render — sincroniza
  // o campo do carrinho quando aparecer, sem sobrescrever o que o cliente digitou.
  useEffect(() => {
    if (phone) setTelefone((t) => t || phone);
  }, [phone]);

  // ─── Funil do site (visitas) ──────────────────────────────────────────────
  // Manda ao KegControl o PROGRESSO do checkout (best-effort, nunca trava a
  // venda). Cada visitante = 1 sessionId (localStorage) que só avança de
  // estágio: INICIOU (entrou com itens) → PREENCHENDO (começou a se
  // identificar) → FINALIZOU (clicou pra ir pro WhatsApp).
  const visitIdRef = useRef<string>("");
  if (!visitIdRef.current) {
    const gen = () => `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    try {
      const k = "ss-visit-id";
      let id = typeof window !== "undefined" ? localStorage.getItem(k) : null;
      if (!id) {
        id = gen();
        if (typeof window !== "undefined") localStorage.setItem(k, id);
      }
      visitIdRef.current = id;
    } catch {
      visitIdRef.current = gen();
    }
  }

  function sendVisit(stage: "INICIOU" | "PREENCHENDO" | "FINALIZOU") {
    if (!visitIdRef.current) return;
    const total = subtotal + (deliveryMethod === "entrega" ? deliveryFee : 0);
    const payload = {
      sessionId: visitIdRef.current,
      stage,
      customerName: address.nome || null,
      phone: telefone || null,
      neighborhood: address.bairro || zone?.name || null,
      city: zone?.city || null,
      deliveryMethod,
      itemsCount: items.reduce((a, it) => a + it.quantity, 0),
      total,
      // Snapshot do que já foi preenchido — pro painel mostrar o card completo,
      // "de acordo com o que foi preenchido" (mesmo formato do pedido finalizado).
      details: JSON.stringify({
        email: address.email.trim() || null,
        document: address.cpfCnpj || null,
        street: address.rua || null,
        number: address.numero || null,
        complement: address.complemento || null,
        hasStairs: address.temEscada || null,
        venueType: address.tipoLocal || null,
        eventDate: address.dataEvento || null,
        eventTime: address.horarioEvento || null,
        chopeiraType: hasChopeira ? chopeiraType : null,
        items: items.map((it) => {
          const p = getProductById(it.productId);
          return {
            id: it.productId,
            name: p?.name ?? it.productId,
            quantity: it.quantity,
            unitPrice: unitPrice(it.productId, it.quantity),
          };
        }),
      }),
    };
    const body = JSON.stringify(payload);
    try {
      // sendBeacon é o mais confiável quando a pessoa está SAINDO da página (o
      // navegador garante o envio mesmo com a aba fechando); cai pro fetch
      // keepalive se não existir. Usa text/plain de propósito: é cross-origin
      // (site → painel), e application/json exigiria preflight CORS que o
      // sendBeacon não faz (falharia calado). O servidor parseia o JSON igual.
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        const ok = navigator.sendBeacon(VISITAS_URL, new Blob([body], { type: "text/plain;charset=UTF-8" }));
        if (ok) return;
      }
      fetch(VISITAS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {});
    } catch {
      // best-effort — nunca atrapalha o checkout
    }
  }

  // RETOMADA PELO CÓDIGO (?p=CODE): o cliente voltou pelo link que o agente
  // mandou no WhatsApp — recarrega o carrinho dele (itens + formulário) de onde
  // parou, em vez de começar vazio. Roda uma vez, best-effort.
  const resumedRef = useRef(false);
  useEffect(() => {
    if (resumedRef.current) return;
    resumedRef.current = true;
    let code = "";
    try {
      code = new URLSearchParams(window.location.search).get("p")?.trim() ?? "";
    } catch {
      code = "";
    }
    if (code.length < 4) return;
    fetch(`${SITE_CART_URL}?code=${encodeURIComponent(code)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const c = data?.cart;
        if (!c) return;
        // Casa a MESMA visita (continuidade do funil): o progresso daqui pra
        // frente atualiza o mesmo registro, não cria um novo.
        if (typeof c.sessionId === "string" && c.sessionId) {
          try {
            localStorage.setItem("ss-visit-id", c.sessionId);
          } catch {
            // sem localStorage — segue com o id em memória
          }
          visitIdRef.current = c.sessionId;
        }
        // Remonta o carrinho.
        clearCart();
        if (Array.isArray(c.items)) {
          for (const it of c.items) {
            if (it?.id && it?.quantity > 0) addItem(it.id, it.quantity);
          }
        }
        if (c.chopeiraType) setChopeiraType(c.chopeiraType);
        if (c.deliveryMethod === "retirada" || c.deliveryMethod === "entrega") {
          setDeliveryMethod(c.deliveryMethod);
        }
        if (c.phone) {
          setTelefone(c.phone);
          setPhone(c.phone);
        }
        setAddress((a) => ({
          ...a,
          nome: c.customerName ?? a.nome,
          email: c.email ?? a.email,
          rua: c.street ?? a.rua,
          numero: c.number ?? a.numero,
          bairro: c.neighborhood ?? a.bairro,
          complemento: c.complement ?? a.complemento,
          cpfCnpj: c.document ?? a.cpfCnpj,
          dataEvento: c.eventDate ?? a.dataEvento,
          horarioEvento: c.eventTime ?? a.horarioEvento,
          temEscada: c.hasStairs === "sim" || c.hasStairs === "nao" ? c.hasStairs : a.temEscada,
          tipoLocal: c.venueType === "casa" || c.venueType === "salao" ? c.venueType : a.tipoLocal,
        }));
      })
      .catch(() => {
        // best-effort — se falhar, o cliente só começa com o carrinho vazio
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Começou o formulário" = tocou em QUALQUER campo que ele mesmo preenche.
  // NÃO conta o bairro (já vem do modal de localização, sem ação no formulário).
  // Basta isso pra a visita virar "preencheu e não finalizou".
  const comecouAPreencher = !!(
    address.nome ||
    telefone ||
    address.email ||
    address.rua ||
    address.numero ||
    address.complemento ||
    address.cpfCnpj ||
    address.dataEvento ||
    address.horarioEvento ||
    address.temEscada ||
    address.tipoLocal ||
    paymentMethod ||
    (hasChopeira && !!chopeiraType)
  );

  // INICIOU: dispara uma vez, quando o carrinho passa a ter itens.
  const iniciouRef = useRef(false);
  useEffect(() => {
    if (!iniciouRef.current && items.length > 0) {
      iniciouRef.current = true;
      sendVisit("INICIOU");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  // PREENCHENDO: assim que o cliente mexe em qualquer campo, com debounce pra
  // não mandar a cada tecla. Reage a todos os campos do formulário.
  useEffect(() => {
    if (!comecouAPreencher || items.length === 0) return;
    const t = window.setTimeout(() => sendVisit("PREENCHENDO"), 1200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    address.nome, telefone, address.email, address.rua, address.numero,
    address.complemento, address.cpfCnpj, address.dataEvento, address.horarioEvento,
    address.temEscada, address.tipoLocal, paymentMethod, chopeiraType, deliveryMethod, items.length,
  ]);

  // FLUSH AO SAIR: quem preencheu algo e fecha/troca de aba sem finalizar é
  // capturado na hora (sendBeacon) — sem isso, quem sai em menos de 1s escapa.
  // Lê sempre o estado MAIS RECENTE via ref, e registra os listeners uma vez.
  // O backend nunca rebaixa quem já finalizou, então disparar aqui é seguro.
  const flushRef = useRef<{ comecou: boolean; itens: number; send: typeof sendVisit }>({
    comecou: false,
    itens: 0,
    send: sendVisit,
  });
  useEffect(() => {
    flushRef.current = { comecou: comecouAPreencher, itens: items.length, send: sendVisit };
  });
  useEffect(() => {
    const flush = () => {
      const s = flushRef.current;
      if (s.comecou && s.itens > 0) s.send("PREENCHENDO");
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  if (sent) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-5xl">✅</p>
        <h1 className="mt-4 text-xl font-bold text-brand-black">Pedido enviado!</h1>
        <p className="mt-2 text-gray-600">
          Abrimos o WhatsApp com o resumo do seu pedido. Finalize por lá com a SS-Chopp.
        </p>
        <Link
          href="/"
          className="mt-6 inline-block rounded-full bg-brand-amber px-6 py-2 font-bold text-white hover:brightness-110"
        >
          Voltar ao catálogo
        </Link>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-5xl">🛒</p>
        <h1 className="mt-4 text-xl font-bold text-brand-black">Seu carrinho está vazio</h1>
        <Link
          href="/"
          className="mt-6 inline-block rounded-full bg-brand-amber px-6 py-2 font-bold text-white hover:brightness-110"
        >
          Ver catálogo
        </Link>
      </div>
    );
  }

  const finalDeliveryFee = deliveryMethod === "entrega" ? deliveryFee : 0;
  const finalTotal = subtotal + finalDeliveryFee;
  // Natal/Ano Novo: valores a combinar (esconde preços e total, mostra aviso).
  const precoACombinar = isDataACombinar(address.dataEvento);
  const dataEsgotada = isDataEsgotada(address.dataEvento);
  const addressComplete = address.rua && address.numero && address.bairro && address.cpfCnpj;
  const telefoneOk = telefone.replace(/\D/g, "").length >= 10;
  // E-mail obrigatório no site: pedidos chegavam sem contato por e-mail.
  // (O agente de WhatsApp não exige — só este checkout.)
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address.email.trim());
  const chopeiraEscolhida = !hasChopeira || !!chopeiraType;
  // Sem preço do painel (carregando/painel fora) não finaliza: o total sairia errado.
  const canFinish =
    pricesReady &&
    meetsMinimum &&
    !!address.nome &&
    telefoneOk &&
    emailOk &&
    (deliveryMethod === "retirada" || addressComplete) &&
    chopeiraEscolhida &&
    !dataEsgotada &&
    !!paymentMethod;

  const isCPFValid = !address.cpfCnpj || isValidCPFOrCNPJ(address.cpfCnpj);

  // Captura o pedido no KegControl como PENDENTE (a SS-Chopp confirma no
  // painel). Best-effort: se falhar, o cliente ainda finaliza pelo WhatsApp —
  // não travamos a venda por causa da captura.
  function capturarPedido() {
    const payload = {
      customerName: address.nome,
      phone: telefone,
      email: address.email.trim() || null,
      document: address.cpfCnpj || null,
      deliveryMethod,
      neighborhood: address.bairro || zone?.name || null,
      city: zone?.city || null,
      street: deliveryMethod === "entrega" ? address.rua || null : null,
      number: deliveryMethod === "entrega" ? address.numero || null : null,
      complement: deliveryMethod === "entrega" ? address.complemento || null : null,
      hasStairs: deliveryMethod === "entrega" ? address.temEscada || null : null,
      venueType: deliveryMethod === "entrega" ? address.tipoLocal || null : null,
      eventDate: address.dataEvento || null,
      eventTime: address.horarioEvento || null,
      chopeiraType: hasChopeira ? chopeiraType : null,
      paymentMethod: paymentMethod || null,
      items: items.map((it) => {
        const p = getProductById(it.productId);
        return {
          id: it.productId,
          name: p?.name ?? it.productId,
          quantity: it.quantity,
          unitPrice: unitPrice(it.productId, it.quantity),
        };
      }),
      total: finalTotal,
    };
    return fetch(PEDIDOS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => {
      // silencioso — captura é best-effort; o WhatsApp é o caminho garantido
    });
  }

  function handleSendToWhatsApp() {
    const lines = items.map((item) => {
      const product = getProductById(item.productId);
      if (!product) return "";
      const lineTotal = unitPrice(item.productId, item.quantity) * item.quantity;
      const valor = precoACombinar ? A_COMBINAR : formatPrice(lineTotal);
      return `    ${product.emoji} ${product.name}\n       ${item.quantity}x = ${valor}`;
    });

    const chopeiraLabel = chopeiraType
      ? CHOPEIRA_VARIANTS.find((v) => v.value === chopeiraType)?.label ?? chopeiraType
      : null;

    const paymentLabel = paymentMethod
      ? PAYMENT_METHODS.find((p) => p.value === paymentMethod)?.label ?? paymentMethod
      : null;

    const deliveryLabel = deliveryMethod === "entrega" ? "🚚 Entrega" : "🏪 Retirada na loja";
    const zoneLine = zone
      ? [`📍 *REGIÃO*: ${zone.name} — ${zone.city}${zone.eta ? ` (entrega ${zone.eta.toLowerCase()})` : ""}`, ""]
      : [];
    const dataFormatada = address.dataEvento
      ? new Date(`${address.dataEvento}T00:00:00`).toLocaleDateString("pt-BR")
      : "";
    const eventoLines = [
      ...(dataFormatada ? [`📅 Data da festa: ${dataFormatada}`] : []),
      ...(address.horarioEvento ? [`🕐 Horário do evento: ${address.horarioEvento}`] : []),
    ];
    const addressLines =
      deliveryMethod === "entrega"
        ? [
            "",
            "📍 *ENDEREÇO DE ENTREGA*",
            `Rua: ${address.rua}, ${address.numero}`,
            `Bairro: ${address.bairro}${address.complemento ? `\nComplemento: ${address.complemento}` : ""}`,
            `Tem escada: ${address.temEscada === "sim" ? "Sim" : address.temEscada === "nao" ? "Não" : "Não informado"}`,
            `Local do evento: ${address.tipoLocal === "casa" ? "Casa" : address.tipoLocal === "salao" ? "Salão" : "Não informado"}`,
          ]
        : [];

    const summary = [
      "╔════════════════════════════════╗",
      "║  🍺 PEDIDO SS-CHOPP DISTRIBUIDORA  ║",
      "╚════════════════════════════════╝",
      "",
      `${deliveryLabel}`,
      ...addressLines,
      "",
      `👤 Nome: ${address.nome}`,
      ...(address.email ? [`📧 E-mail: ${address.email.trim()}`] : []),
      `🪪 CPF/CNPJ: ${address.cpfCnpj}`,
      ...(telefone ? [`📱 Telefone: ${telefone}`] : []),
      "",
      ...zoneLine,
      ...(eventoLines.length ? [...eventoLines, ""] : []),
      "📦 *ITENS DO PEDIDO*",
      ...lines,
      ...(chopeiraLabel ? ["", `🍺 Chopeira: ${chopeiraLabel}`] : []),
      "",
      "─────────────────────────────────",
      ...(precoACombinar
        ? [
            "🎄 *Natal / Ano Novo*",
            `✅ *TOTAL: ${A_COMBINAR}* (a equipe passa os valores)`,
          ]
        : [
            `💰 Subtotal: ${formatPrice(subtotal)}`,
            `🚛 Taxa de entrega: ${finalDeliveryFee > 0 ? formatPrice(finalDeliveryFee) : "GRÁTIS 🎉"}`,
            "",
            `✅ *TOTAL: ${formatPrice(finalTotal)}*`,
          ]),
      "─────────────────────────────────",
      "",
      ...(paymentLabel ? [`💳 Pagamento: ${paymentLabel}`, ""] : []),
      // Estoque não é 100% controlado: o cliente já sabe que a confirmação depende da conferência.
      "📦 Sei que o pedido só fica confirmado depois que a equipe conferir o estoque.",
      "",
      "💬 Confirme o pedido por favor!",
    ].join("\n");

    // Dispara a captura ANTES de abrir o WhatsApp (o open pode trocar de aba /
    // congelar o contexto no mobile). Não aguardamos — é best-effort.
    sendVisit("FINALIZOU");
    capturarPedido();

    // Conversão para o gestor de tráfego (GTM). Sem dados pessoais; nunca quebra o checkout.
    try {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({
        event: "pedido_whatsapp",
        value: precoACombinar ? undefined : finalTotal,
        currency: "BRL",
        items_count: items.reduce((a, it) => a + it.quantity, 0),
      });
    } catch {
      // tracking é best-effort
    }

    const url = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(summary)}`;
    window.open(url, "_blank");
    setSent(true);
    clearCart();
  }

  // "Tirar dúvida no WhatsApp" — NÃO finaliza. Garante que o carrinho está salvo
  // (pro agente achar pelo código) e abre o WhatsApp já com o CÓDIGO do pedido —
  // assim o agente reconhece e continua de onde o cliente parou, mesmo que ele
  // mande de outro número.
  function handleAskOnWhatsApp() {
    sendVisit("PREENCHENDO"); // best-effort: salva o estado atual antes de sair
    const code = (visitIdRef.current.split("_").pop() ?? "").toLowerCase();
    const primeiro = (address.nome || "").trim().split(/\s+/)[0] || "";
    const saud = primeiro ? `Oi! Aqui é ${primeiro}. ` : "Oi! ";
    const text = `${saud}Tô montando meu pedido no site e queria tirar uma dúvida 🍺 (pedido #${code})`;
    try {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ event: "duvida_whatsapp" });
    } catch {
      // tracking é best-effort
    }
    const url = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank");
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="mb-4 text-2xl font-extrabold text-brand-black">Seu Carrinho</h1>

      <div className="flex flex-col gap-3">
        {items.map((item) => {
          const product = getProductById(item.productId);
          if (!product) return null;
          const lineTotal = unitPrice(item.productId, item.quantity) * item.quantity;
          const savings = savingsOf(item.productId, item.quantity);

          return (
            <div
              key={item.productId}
              className="flex items-center gap-4 rounded-xl border border-brand-black/10 bg-white p-3 shadow-sm"
            >
              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand-cream text-3xl">
                {product.image ? (
                  <img
                    src={`${product.image}?w=120&q=80&auto=format&fit=crop`}
                    alt={product.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  product.emoji
                )}
              </div>
              <div className="flex-1">
                <p className="font-bold text-brand-black">{product.name}</p>
                <p className="text-sm text-gray-500">
                  {precoACombinar
                    ? A_COMBINAR
                    : pricesReady
                      ? `${formatPrice(unitPrice(item.productId, item.quantity))}/un.`
                      : "—"}
                </p>
                <div className="mt-1 flex items-center gap-2">
                  <button
                    onClick={() => updateQuantity(item.productId, Math.max(0, item.quantity - 1))}
                    className="h-7 w-7 rounded-full bg-gray-100 font-bold hover:bg-gray-200"
                  >
                    −
                  </button>
                  <span className="min-w-8 text-center text-sm font-semibold">{item.quantity}</span>
                  <button
                    onClick={() => updateQuantity(item.productId, item.quantity + 1)}
                    className="h-7 w-7 rounded-full bg-gray-100 font-bold hover:bg-gray-200"
                  >
                    +
                  </button>
                </div>
              </div>
              <div className="flex flex-col items-end gap-2">
                <p className="font-bold text-brand-amber">{precoACombinar ? A_COMBINAR : pricesReady ? formatPrice(lineTotal) : "—"}</p>
                {!precoACombinar && savings > 0 && (
                  <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-700">
                    economizou {formatPrice(savings)}
                  </span>
                )}
                <button
                  onClick={() => removeItem(item.productId)}
                  className="text-xs text-gray-400 hover:text-brand-amber"
                >
                  remover
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {!pricesReady && (
        <p className="mt-4 rounded-lg bg-yellow-50 px-4 py-2 text-sm text-yellow-800">
          {pricingStatus === "loading"
            ? "Carregando os preços da sua região…"
            : "Não conseguimos carregar os preços agora. Recarregue a página ou fale com a gente no WhatsApp."}
        </p>
      )}
      {pricesReady && !meetsMinimum && (
        <p className="mt-4 rounded-lg bg-yellow-50 px-4 py-2 text-sm text-yellow-800">
          Pedido mínimo de {formatPrice(minimumOrder)}. Faltam {formatPrice(minimumOrder - subtotal)} para finalizar.
        </p>
      )}
      {!chopeiraEscolhida && (
        <p className="mt-4 rounded-lg bg-yellow-50 px-4 py-2 text-sm text-yellow-800">
          Escolha qual chopeira você prefere (elétrica ou de gelo) para finalizar.
        </p>
      )}
      {dataEsgotada && (
        <p className="mt-4 rounded-lg bg-yellow-50 px-4 py-2 text-sm text-yellow-800">
          A data escolhida está esgotada — escolha outra data para finalizar.
        </p>
      )}
      {!paymentMethod && (
        <p className="mt-4 rounded-lg bg-yellow-50 px-4 py-2 text-sm text-yellow-800">
          Escolha a forma de pagamento para finalizar.
        </p>
      )}
      {!emailOk && (
        <p className="mt-4 rounded-lg bg-yellow-50 px-4 py-2 text-sm text-yellow-800">
          Informe um e-mail válido para finalizar.
        </p>
      )}

      <div className="mt-6 rounded-xl border border-brand-black/10 bg-white p-4 shadow-sm">
        <h2 className="mb-3 font-bold text-brand-black">Seus dados</h2>
        <div className="flex flex-col gap-2">
          <input
            placeholder="Nome completo"
            value={address.nome}
            onChange={(e) => setAddress({ ...address, nome: e.target.value })}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
          <input
            type="tel"
            inputMode="numeric"
            placeholder="WhatsApp com DDD"
            value={telefone}
            onChange={(e) => {
              setTelefone(e.target.value);
              setPhone(e.target.value);
            }}
            className={`w-full rounded-md border px-3 py-2 text-sm ${
              telefone && !telefoneOk ? "border-red-400 bg-red-50" : "border-gray-300"
            }`}
          />
          <input
            type="email"
            required
            autoComplete="email"
            inputMode="email"
            placeholder="E-mail"
            value={address.email}
            onChange={(e) => setAddress({ ...address, email: e.target.value })}
            className={`w-full rounded-md border px-3 py-2 text-sm ${
              address.email && !emailOk ? "border-red-400 bg-red-50" : "border-gray-300"
            }`}
          />
        </div>

        {hasChopeira && (
          <div className="mt-4">
            <label className="mb-1 block text-xs font-semibold text-gray-500">Qual chopeira você prefere?</label>
            <div className="flex gap-2">
              {CHOPEIRA_VARIANTS.map((v) => (
                <button
                  key={v.value}
                  type="button"
                  onClick={() => setChopeiraType(v.value)}
                  className={`flex-1 rounded-full px-4 py-2 text-sm font-semibold transition ${
                    chopeiraType === v.value
                      ? "bg-brand-black text-brand-cream"
                      : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="mt-6 rounded-xl border border-brand-black/10 bg-white p-4 shadow-sm">
        <h2 className="mb-3 font-bold text-brand-black">Entrega ou retirada?</h2>
        <div className="flex gap-2">
          {(["entrega", "retirada"] as DeliveryMethod[]).map((m) => (
            <button
              key={m}
              onClick={() => setDeliveryMethod(m)}
              className={`flex-1 rounded-full px-4 py-2 text-sm font-semibold transition ${
                deliveryMethod === m
                  ? "bg-brand-black text-brand-cream"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              {m === "entrega" ? "Entrega" : "Retirada na loja"}
            </button>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-2">
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-semibold text-gray-500">Para qual data?</label>
            <input
              type="date"
              value={address.dataEvento}
              onChange={(e) => setAddress({ ...address, dataEvento: e.target.value })}
              className={`block h-11 w-full min-w-0 appearance-none rounded-md border px-3 text-sm text-gray-900 [&::-webkit-date-and-time-value]:text-left ${
                dataEsgotada ? "border-red-400 bg-red-50" : "border-gray-300 bg-white"
              }`}
            />
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-semibold text-gray-500">Horário do evento?</label>
            <input
              type="time"
              value={address.horarioEvento}
              onChange={(e) => setAddress({ ...address, horarioEvento: e.target.value })}
              className="block h-11 w-full min-w-0 appearance-none rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 [&::-webkit-date-and-time-value]:text-left"
            />
          </div>
        </div>

        {dataEsgotada && (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            📅 {esgotadasLabel()} de dezembro estão esgotados. Escolha outra data ou fale com a gente no WhatsApp.
          </p>
        )}

        {precoACombinar && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            🎄 Natal / Ano Novo: nessa data os valores são <b>a combinar</b> com a equipe da SS-Chopp. Finalize o pedido normalmente que a gente passa os valores por lá. 😉
          </p>
        )}

        {deliveryMethod === "entrega" && (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <input
              placeholder="Rua"
              value={address.rua}
              onChange={(e) => setAddress({ ...address, rua: e.target.value })}
              className="col-span-2 rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
            <input
              placeholder="Número"
              value={address.numero}
              onChange={(e) => setAddress({ ...address, numero: e.target.value })}
              className="rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
            <input
              placeholder="Bairro"
              value={address.bairro}
              onChange={(e) => setAddress({ ...address, bairro: e.target.value })}
              className="rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
            <input
              placeholder="Complemento (opcional)"
              value={address.complemento}
              onChange={(e) => setAddress({ ...address, complemento: e.target.value })}
              className="col-span-2 rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-semibold text-gray-500">Tem escada no local?</label>
              <div className="flex gap-2">
                {(["sim", "nao"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAddress({ ...address, temEscada: v })}
                    className={`flex-1 rounded-full px-4 py-2 text-sm font-semibold transition ${
                      address.temEscada === v
                        ? "bg-brand-black text-brand-cream"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                    }`}
                  >
                    {v === "sim" ? "Sim" : "Não"}
                  </button>
                ))}
              </div>
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-semibold text-gray-500">O evento será casa ou salão?</label>
              <div className="flex gap-2">
                {(["casa", "salao"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAddress({ ...address, tipoLocal: v })}
                    className={`flex-1 rounded-full px-4 py-2 text-sm font-semibold transition ${
                      address.tipoLocal === v
                        ? "bg-brand-black text-brand-cream"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                    }`}
                  >
                    {v === "casa" ? "Casa" : "Salão"}
                  </button>
                ))}
              </div>
            </div>
            <div className="col-span-2 flex gap-2 items-center">
              <input
                placeholder="CPF ou CNPJ"
                value={address.cpfCnpj}
                onChange={(e) => setAddress({ ...address, cpfCnpj: e.target.value })}
                className={`flex-1 rounded-md border px-3 py-2 text-sm ${
                  address.cpfCnpj
                    ? isCPFValid
                      ? "border-green-500 bg-green-50"
                      : "border-red-500 bg-red-50"
                    : "border-gray-300"
                }`}
              />
              {address.cpfCnpj && (
                <span className="text-lg">
                  {isCPFValid ? "✅" : "❌"}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="mt-6 rounded-xl border border-brand-black/10 bg-white p-4 shadow-sm">
        <h2 className="mb-3 font-bold text-brand-black">Forma de pagamento</h2>
        <div className="grid grid-cols-2 gap-2">
          {PAYMENT_METHODS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setPaymentMethod(p.value)}
              className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
                paymentMethod === p.value
                  ? "bg-brand-black text-brand-cream"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6 rounded-xl border border-brand-black/10 bg-white p-4 shadow-sm">
        {precoACombinar || !pricesReady ? (
          <div className="flex items-center justify-between">
            <span className="text-lg font-extrabold text-brand-black">Total</span>
            <span className="text-lg font-extrabold text-brand-amber">{precoACombinar ? A_COMBINAR : "—"}</span>
          </div>
        ) : (
          <>
            <div className="flex justify-between text-sm text-gray-600">
              <span>Subtotal</span>
              <span>{formatPrice(subtotal)}</span>
            </div>
            <div className="flex justify-between text-sm text-gray-600">
              <span>Taxa de entrega</span>
              {finalDeliveryFee > 0 ? (
                <span>{formatPrice(finalDeliveryFee)}</span>
              ) : (
                <span className="font-bold text-green-600">Grátis 🎉</span>
              )}
            </div>
            <div className="mt-2 flex justify-between border-t border-gray-100 pt-2 text-lg font-extrabold text-brand-black">
              <span>Total</span>
              <span>{formatPrice(finalTotal)}</span>
            </div>
          </>
        )}
      </div>

      {/* Estoque não é 100% controlado: avisa antes de pedir que a equipe confere e confirma. */}
      {items.length > 0 && (
        <div className="mt-4 rounded-lg border border-brand-amber/30 bg-brand-amber/10 px-4 py-3 text-sm text-brand-black">
          <p className="font-bold">📦 Seu pedido ainda não está confirmado.</p>
          <p>Nossa equipe vai conferir o estoque e confirmar com você pelo WhatsApp.</p>
        </div>
      )}

      <button
        onClick={handleSendToWhatsApp}
        disabled={!canFinish}
        className={`mt-4 flex w-full items-center justify-center gap-2 rounded-full px-6 py-3 text-center font-bold text-white transition ${
          canFinish ? "bg-green-600 hover:brightness-110" : "pointer-events-none bg-gray-300"
        }`}
      >
        Finalizar pedido via WhatsApp
      </button>

      {items.length > 0 && (
        <button
          type="button"
          onClick={handleAskOnWhatsApp}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-full border-2 border-green-600 px-6 py-3 text-center font-bold text-green-700 transition hover:bg-green-50"
        >
          💬 Tirar dúvida no WhatsApp
        </button>
      )}
    </div>
  );
}
