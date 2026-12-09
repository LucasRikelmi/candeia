// Painel do CNEFE 2022. Sem dependências: SVG para as barras, canvas para o mapa, HTML para tabelas.
// Os dados são somas por município/UF/célula geradas por pipeline/agregar_painel.py + montar_painel.py.

const URL_DADOS = "dados/cnefe2022.json";

const ESPECIES = [
  ["e1", "Domicílio particular"], ["e2", "Domicílio coletivo"], ["e3", "Agropecuário"],
  ["e4", "Ensino"], ["e5", "Saúde"], ["e6", "Outras finalidades"],
  ["e7", "Em construção"], ["e8", "Religioso"],
];
const NIVEIS = [
  ["g1", "1 · Endereço"], ["g2", "2 · Ajustada"], ["g3", "3 · Estimada"],
  ["g4", "4 · Face de quadra"], ["g5", "5 · Localidade"], ["g6", "6 · Setor"],
];
const SOMAVEIS = ["n", "e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "g1", "g2", "g3", "g4", "g5", "g6",
  "sem_numero", "quadra_lote", "cep_000", "ceps", "vias", "setores"];
const LIMIARES_MAPA = [10, 100, 1000, 10000, 100000]; // 6 faixas

const fmt = new Intl.NumberFormat("pt-BR");
const fmtPct = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const num = (v) => fmt.format(v);
const pct = (a, b) => (b ? `${fmtPct.format((100 * a) / b)}%` : "–");
const razao = (a, b) => (b ? a / b : 0);
const milhoes = (v) => (v >= 1e6 ? `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(v / 1e6)} milhões` : num(v));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const $ = (id) => document.getElementById(id);

let D; // dados
let MUN = []; // municípios como objetos
const porCod = new Map();
const estado = { uf: "", mun: "", ordem: "n", asc: false, limite: 25 };

// ---------- tooltip ----------
const tip = $("tip");
function mostrarTip(html, x, y) {
  tip.innerHTML = html; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  const px = Math.min(x + 14, innerWidth - r.width - 8), py = y + 14 + r.height > innerHeight ? y - r.height - 10 : y + 14;
  tip.style.left = `${Math.max(8, px)}px`; tip.style.top = `${Math.max(8, py)}px`;
}
const esconderTip = () => { tip.hidden = true; };

// ---------- dados ----------
function somar(linhas) {
  const t = Object.fromEntries(SOMAVEIS.map((k) => [k, 0]));
  for (const m of linhas) for (const k of SOMAVEIS) t[k] += m[k];
  t.municipios = linhas.length;
  return t;
}
const escopoLinhas = () => (estado.mun ? [porCod.get(estado.mun)] : estado.uf ? MUN.filter((m) => m.uf === estado.uf) : MUN);
const estab = (t) => t.e3 + t.e4 + t.e5 + t.e6 + t.e8;
const noEndereco = (t) => t.g1 + t.g2 + t.g3;

// ---------- KPIs ----------
function kpis(t) {
  const itens = [
    ["Endereços", num(t.n), t.municipios > 1 ? `em ${num(t.municipios)} municípios` : "no município"],
    ["Domicílios particulares", pct(t.e1, t.n), `${num(t.e1)} endereços`],
    ["Estabelecimentos", pct(estab(t), t.n), `${num(estab(t))}, sem contar obras`],
    ["Sem número de porta", pct(t.sem_numero, t.n), `${num(t.sem_numero)} endereços`],
    ["Com quadra e lote", pct(t.quadra_lote, t.n), "no complemento do endereço"],
    ["Coordenada no endereço", pct(noEndereco(t), t.n), "níveis 1 a 3"],
    ["CEPs", num(t.ceps), `${num(t.vias)} vias`],
  ];
  $("kpis").innerHTML = itens.map(([r, v, s]) => `<dl class="bi-kpi"><dt>${r}</dt><dd>${v}</dd><small>${esc(s)}</small></dl>`).join("");
}

// ---------- barras ----------
function barras(alvo, itens, total, { rotuloLargura = 0.42 } = {}) {
  const el = $(alvo);
  const W = Math.max(280, el.clientWidth || 320), H = 26, G = 6;
  const max = Math.max(1, ...itens.map((i) => i[1]));
  const xL = Math.round(W * rotuloLargura), wV = 92, wB = Math.max(40, W - xL - wV);
  const linhas = itens.map(([rot, v], i) => {
    const y = i * (H + G), w = Math.max(v > 0 ? 3 : 0, (v / max) * wB);
    const r = Math.min(4, w / 2);
    // Ponta arredondada só no fim da barra (a base fica reta, ancorada no zero).
    const caminho = w > 0 ? `M${xL},${y + 5}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${H - 10 - 2 * r}a${r},${r} 0 0 1 -${r},${r}h-${w - r}z` : "";
    const dica = `<b>${esc(rot)}</b><br>${num(v)} <span>· ${pct(v, total)}</span>`;
    return `<g class="linha" tabindex="0" data-dica="${esc(dica)}" aria-label="${esc(rot)}: ${num(v)}, ${pct(v, total)}">
      <rect class="alvo" x="0" y="${y}" width="${W}" height="${H + G}"/>
      <text class="rot" x="0" y="${y + H / 2 + 4}">${esc(cortar(rot, xL))}</text>
      <rect class="trilho" x="${xL}" y="${y + 5}" width="${wB}" height="${H - 10}" rx="2"/>
      <path class="barra" d="${caminho}"/>
      <text class="val" x="${W}" y="${y + H / 2 + 4}" text-anchor="end">${pct(v, total)}</text></g>`;
  });
  const altura = itens.length * (H + G) - G;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${altura}" role="list">${linhas.join("")}</svg>`;
  el.querySelectorAll(".linha").forEach((g) => {
    g.setAttribute("role", "listitem");
    g.addEventListener("pointermove", (e) => mostrarTip(g.dataset.dica, e.clientX, e.clientY));
    g.addEventListener("pointerleave", esconderTip);
    g.addEventListener("focus", () => { const r = g.getBoundingClientRect(); mostrarTip(g.dataset.dica, r.left + r.width / 2, r.bottom); });
    g.addEventListener("blur", esconderTip);
  });
}
function cortar(s, px) {
  const max = Math.floor(px / 6.6);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function tiposVia() {
  const uf = estado.uf;
  let lista;
  if (uf) lista = D.tipos_via[uf] || [];
  else {
    const soma = new Map();
    for (const l of Object.values(D.tipos_via)) for (const [t, n] of l) soma.set(t, (soma.get(t) || 0) + n);
    const outros = soma.get("(outros)") || 0; soma.delete("(outros)");
    lista = [...soma].sort((a, b) => b[1] - a[1]);
    lista = [...lista.slice(0, 12), ["(outros)", outros + lista.slice(12).reduce((s, [, n]) => s + n, 0)]];
  }
  lista = lista.filter(([, n]) => n > 0);
  const semOutros = lista.filter(([t]) => t !== "(outros)").slice(0, 10);
  const resto = lista.reduce((s, [, n]) => s + n, 0) - semOutros.reduce((s, [, n]) => s + n, 0);
  const itens = [...semOutros.map(([t, n]) => [titulo(t), n]), ["Outros tipos", resto]];
  const total = itens.reduce((s, [, n]) => s + n, 0);
  $("s-vias").textContent = estado.mun
    ? `Endereços por tipo de via em ${D.ufs.find((u) => u.sigla === uf).nome} (o recorte por tipo é por UF).`
    : uf ? "Endereços por tipo de via." : "Endereços por tipo de via no Brasil (soma dos 15 tipos mais comuns de cada UF; o resto entra em outros).";
  barras("g-vias", itens, total, { rotuloLargura: 0.4 });
}
const titulo = (s) => s.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());

// ---------- mapa ----------
const canvas = $("bi-mapa-canvas");
let projecao = null;
const celulasPorChave = new Map();
function coresMapa() {
  const cs = getComputedStyle(document.documentElement);
  return [1, 2, 3, 4, 5, 6].map((i) => cs.getPropertyValue(`--seq-${i}`).trim());
}
const faixa = (n) => { let i = 0; while (i < LIMIARES_MAPA.length && n >= LIMIARES_MAPA[i]) i++; return i; };

function desenharMapa() {
  const caixa = canvas.parentElement.getBoundingClientRect();
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(caixa.width * dpr); canvas.height = Math.round(caixa.height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, caixa.width, caixa.height);
  const passo = D.grade.passo_graus;
  const iu = estado.uf ? D.ufs.findIndex((u) => u.sigla === estado.uf) : -1;
  const foco = D.grade.celulas.filter((c) => iu < 0 || c[3] === iu);
  if (!foco.length) return;
  let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
  for (const [y, x] of foco) { if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x; }
  const latMed = ((y0 + y1 + 1) / 2) * passo;
  const kx = Math.cos((latMed * Math.PI) / 180);
  const pad = 16;
  const larg = (x1 - x0 + 1) * passo * kx, alt = (y1 - y0 + 1) * passo;
  const s = Math.min((caixa.width - 2 * pad) / larg, (caixa.height - 2 * pad) / alt);
  const ox = (caixa.width - larg * s) / 2, oy = (caixa.height - alt * s) / 2;
  projecao = { passo, kx, s, ox, oy, x0, y1 };
  const lado = Math.max(1, passo * s * kx + 0.35), ladoY = Math.max(1, passo * s + 0.35);
  const cores = coresMapa();
  const px = (x) => ox + (x - x0) * passo * kx * s, py = (y) => oy + (y1 - y) * passo * s;
  // Fora da UF: desenhado esmaecido, para dar contexto.
  if (iu >= 0) {
    ctx.globalAlpha = 0.14;
    for (const [y, x, n, u] of D.grade.celulas) if (u !== iu) { ctx.fillStyle = cores[faixa(n)]; ctx.fillRect(px(x), py(y), lado, ladoY); }
    ctx.globalAlpha = 1;
  }
  for (const [y, x, n] of foco) { ctx.fillStyle = cores[faixa(n)]; ctx.fillRect(px(x), py(y), lado, ladoY); }
  // Sede do município escolhido: anel com contorno da superfície.
  const m = estado.mun && porCod.get(estado.mun);
  if (m && m.lat != null) {
    const cx = px(m.lon / passo), cy = py(m.lat / passo - 1);
    const cs = getComputedStyle(document.documentElement);
    ctx.lineWidth = 4; ctx.strokeStyle = cs.getPropertyValue("--card").trim();
    ctx.beginPath(); ctx.arc(cx, cy, 9, 0, 2 * Math.PI); ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = cs.getPropertyValue("--accent").trim();
    ctx.beginPath(); ctx.arc(cx, cy, 9, 0, 2 * Math.PI); ctx.stroke();
  }
}

function celulaEm(e) {
  if (!projecao) return null;
  const r = canvas.getBoundingClientRect();
  const { passo, kx, s, ox, oy, x0, y1 } = projecao;
  const x = Math.floor((e.clientX - r.left - ox) / (passo * kx * s)) + x0;
  const y = y1 - Math.floor((e.clientY - r.top - oy) / (passo * s));
  return celulasPorChave.get(`${y},${x}`) || null;
}
canvas.addEventListener("pointermove", (e) => {
  const c = celulaEm(e);
  if (!c) return esconderTip();
  const p = D.grade.passo_graus;
  const ufs = c.porUf.map(([u, n]) => `${D.ufs[u].sigla} ${num(n)}`).join(" · ");
  mostrarTip(`<b>${num(c.n)}</b> endereços<br><span>${ufs}<br>${fmtPct.format(c.y * p)}°, ${fmtPct.format(c.x * p)}° (célula de 0,1°)</span>`, e.clientX, e.clientY);
});
canvas.addEventListener("pointerleave", esconderTip);
canvas.addEventListener("click", (e) => {
  const c = celulaEm(e);
  if (!c) return;
  const [u] = c.porUf.reduce((a, b) => (b[1] > a[1] ? b : a));
  definir({ uf: D.ufs[u].sigla, mun: "" });
});

function legendaMapa() {
  const cores = coresMapa();
  const rot = ["1–9", "10–99", "100–999", "1 mil–9.999", "10 mil–99.999", "100 mil ou mais"];
  $("leg-mapa").innerHTML = `<span>Endereços por célula:</span>` +
    rot.map((r, i) => `<span class="passo"><i style="background:${cores[i]}"></i>${r}</span>`).join("");
}

// ---------- tabela por UF ----------
function tabelaUfs() {
  const linhas = D.ufs.map((u) => ({ u, t: somar(MUN.filter((m) => m.uf === u.sigla)) })).sort((a, b) => b.t.n - a.t.n);
  const cols = [
    ["Endereços", (t) => t.n, (t) => num(t.n)],
    ["Municípios", (t) => t.municipios, (t) => num(t.municipios)],
    ["Domicílios", (t) => razao(t.e1, t.n), (t) => pct(t.e1, t.n)],
    ["Estabelec.", (t) => razao(estab(t), t.n), (t) => pct(estab(t), t.n)],
    ["Sem número", (t) => razao(t.sem_numero, t.n), (t) => pct(t.sem_numero, t.n)],
    ["Quadra e lote", (t) => razao(t.quadra_lote, t.n), (t) => pct(t.quadra_lote, t.n)],
    ["CEP final 000", (t) => razao(t.cep_000, t.n), (t) => pct(t.cep_000, t.n)],
    ["Coord. no endereço", (t) => razao(noEndereco(t), t.n), (t) => pct(noEndereco(t), t.n)],
  ];
  const ext = cols.map(([, f]) => { const v = linhas.map((l) => f(l.t)); return [Math.min(...v), Math.max(...v)]; });
  const head = `<thead><tr><th scope="col">UF</th>${cols.map(([c]) => `<th scope="col">${c}</th>`).join("")}</tr></thead>`;
  const body = linhas.map(({ u, t }) => `<tr data-uf="${u.sigla}" aria-selected="${estado.uf === u.sigla}" tabindex="0">
    <th scope="row">${esc(u.nome)} <small>${u.sigla}</small></th>
    ${cols.map(([, f, s], i) => { const [a, b] = ext[i]; const tt = b > a ? (f(t) - a) / (b - a) : 0;
      return `<td data-t style="--t:${tt.toFixed(3)}">${s(t)}</td>`; }).join("")}</tr>`).join("");
  const tab = $("t-ufs");
  tab.innerHTML = `<caption class="mono" hidden>Indicadores por UF</caption>${head}<tbody>${body}</tbody>`;
  tab.querySelectorAll("tbody tr").forEach((tr) => {
    const ir = () => definir({ uf: estado.uf === tr.dataset.uf ? "" : tr.dataset.uf, mun: "" });
    tr.addEventListener("click", ir);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ir(); } });
  });
}

// ---------- tabela de municípios ----------
const COLS_MUN = [
  ["nome", "Município", (m) => m.nome, (m) => `${esc(m.nome)} <small>${m.uf}</small>`],
  ["n", "Endereços", (m) => m.n, (m) => num(m.n)],
  ["dom", "Domicílios", (m) => razao(m.e1, m.n), (m) => pct(m.e1, m.n)],
  ["sn", "Sem número", (m) => razao(m.sem_numero, m.n), (m) => pct(m.sem_numero, m.n)],
  ["ql", "Quadra e lote", (m) => razao(m.quadra_lote, m.n), (m) => pct(m.quadra_lote, m.n)],
  ["cep", "CEP final 000", (m) => razao(m.cep_000, m.n), (m) => pct(m.cep_000, m.n)],
  ["coord", "Coord. no endereço", (m) => razao(noEndereco(m), m.n), (m) => pct(noEndereco(m), m.n)],
  ["ceps", "CEPs", (m) => m.ceps, (m) => num(m.ceps)],
  ["vias", "Vias", (m) => m.vias, (m) => num(m.vias)],
];
function tabelaMuns() {
  const base = estado.uf ? MUN.filter((m) => m.uf === estado.uf) : MUN;
  const col = COLS_MUN.find((c) => c[0] === estado.ordem);
  const lista = [...base].sort((a, b) => {
    const va = col[2](a), vb = col[2](b);
    const c = typeof va === "string" ? va.localeCompare(vb, "pt-BR") : va - vb;
    return estado.asc ? c : -c;
  });
  const vis = lista.slice(0, estado.limite);
  $("s-mun").textContent = `${num(base.length)} municípios${estado.uf ? ` em ${D.ufs.find((u) => u.sigla === estado.uf).nome}` : ""}. Clique no cabeçalho para ordenar e na linha para filtrar.`;
  const head = `<thead><tr>${COLS_MUN.map(([k, r]) => `<th scope="col"${k === estado.ordem ? ` aria-sort="${estado.asc ? "ascending" : "descending"}"` : ""}><button type="button" data-k="${k}">${r}</button></th>`).join("")}</tr></thead>`;
  const body = vis.map((m) => `<tr data-cod="${m.cod}" tabindex="0" aria-selected="${estado.mun === m.cod}">${COLS_MUN.map(([, , , s], i) => (i === 0 ? `<th scope="row">${s(m)}</th>` : `<td>${s(m)}</td>`)).join("")}</tr>`).join("");
  const tab = $("t-muns");
  tab.innerHTML = `${head}<tbody>${body}</tbody>`;
  tab.querySelectorAll("thead button").forEach((b) => b.addEventListener("click", () => {
    if (estado.ordem === b.dataset.k) estado.asc = !estado.asc; else { estado.ordem = b.dataset.k; estado.asc = b.dataset.k === "nome"; }
    tabelaMuns();
    tab.querySelector(`thead button[data-k="${estado.ordem}"]`).focus();
  }));
  tab.querySelectorAll("tbody tr").forEach((tr) => {
    const ir = () => { const m = porCod.get(tr.dataset.cod); definir(estado.mun === m.cod ? { mun: "" } : { uf: m.uf, mun: m.cod }); };
    tr.addEventListener("click", ir);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ir(); } });
  });
  const mais = $("mais");
  mais.hidden = lista.length <= estado.limite;
  mais.textContent = `Mostrar mais (${num(Math.min(50, lista.length - estado.limite))})`;
}
$("mais").addEventListener("click", () => { estado.limite += 50; tabelaMuns(); });

// ---------- filtros e estado ----------
const rotuloMun = (m) => `${m.nome} - ${m.uf}`;
function definir(mud, { hist = true } = {}) {
  Object.assign(estado, mud);
  if (estado.mun && porCod.get(estado.mun)?.uf !== estado.uf) estado.uf = porCod.get(estado.mun).uf;
  if ("uf" in mud && !("limite" in mud)) estado.limite = 25;
  if (hist) {
    const p = new URLSearchParams();
    if (estado.uf) p.set("uf", estado.uf);
    if (estado.mun) p.set("mun", estado.mun);
    history.replaceState(null, "", p.size ? `#${p}` : location.pathname);
  }
  render();
}
function lerHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const uf = (p.get("uf") || "").toUpperCase(), mun = p.get("mun") || "";
  return { uf: D.ufs.some((u) => u.sigla === uf) ? uf : "", mun: porCod.has(mun) ? mun : "" };
}

function render() {
  const linhas = escopoLinhas();
  const t = somar(linhas);
  const nomeUf = estado.uf && D.ufs.find((u) => u.sigla === estado.uf).nome;
  const m = estado.mun && porCod.get(estado.mun);
  $("escopo").innerHTML = m ? `Mostrando <b>${esc(m.nome)}</b>, ${esc(nomeUf)}` : estado.uf ? `Mostrando <b>${esc(nomeUf)}</b>` : "Mostrando <b>Brasil</b>";
  $("f-uf").value = estado.uf;
  $("f-mun").value = m ? rotuloMun(m) : "";
  kpis(t);
  barras("g-especie", ESPECIES.map(([k, r]) => [r, t[k]]), t.n, { rotuloLargura: 0.5 });
  barras("g-coord", NIVEIS.map(([k, r]) => [r, t[k]]), t.n, { rotuloLargura: 0.5 });
  tiposVia();
  desenharMapa();
  tabelaUfs();
  tabelaMuns();
  preencherLista();
}
function preencherLista() {
  const base = estado.uf ? MUN.filter((m) => m.uf === estado.uf) : MUN;
  $("l-mun").innerHTML = base.map((m) => `<option value="${esc(rotuloMun(m))}"></option>`).join("");
}

$("f-uf").addEventListener("change", (e) => definir({ uf: e.target.value, mun: "" }));
$("f-mun").addEventListener("change", (e) => {
  const v = e.target.value.trim().toLowerCase();
  if (!v) return definir({ mun: "" });
  const m = MUN.find((x) => rotuloMun(x).toLowerCase() === v) ||
    (() => { const c = MUN.filter((x) => x.nome.toLowerCase() === v && (!estado.uf || x.uf === estado.uf)); return c.length === 1 ? c[0] : null; })();
  if (m) definir({ uf: m.uf, mun: m.cod });
});
$("f-limpar").addEventListener("click", () => definir({ uf: "", mun: "" }));
addEventListener("hashchange", () => definir(lerHash(), { hist: false }));
document.addEventListener("themechange", () => { if (D) { legendaMapa(); desenharMapa(); } });
// Redesenha só quando a largura muda (a altura muda a cada render e não pode disparar outro).
let pendente = 0, largura = 0;
new ResizeObserver(([e]) => {
  const w = Math.round(e.contentRect.width);
  if (w === largura) return;
  largura = w;
  cancelAnimationFrame(pendente); pendente = requestAnimationFrame(() => { if (D) render(); });
}).observe($("bi"));

// ---------- início ----------
(async () => {
  try {
    const r = await fetch(URL_DADOS);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    D = await r.json();
  } catch (e) {
    $("bi").setAttribute("aria-busy", "false");
    $("aviso").hidden = false;
    $("aviso").textContent = `Não foi possível carregar os dados (${e.message}). Recarregue a página.`;
    return;
  }
  const idx = Object.fromEntries(D.campos.map((c, i) => [c, i]));
  MUN = D.municipios.map((l) => {
    const o = Object.fromEntries(D.campos.map((c) => [c, l[idx[c]]]));
    o.uf = D.ufs[o.uf].sigla;
    return o;
  });
  for (const m of MUN) porCod.set(m.cod, m);
  for (const [y, x, n, u] of D.grade.celulas) {
    const k = `${y},${x}`;
    const c = celulasPorChave.get(k) || { y, x, n: 0, porUf: [] };
    c.n += n; c.porUf.push([u, n]);
    celulasPorChave.set(k, c);
  }
  $("f-uf").insertAdjacentHTML("beforeend", D.ufs.slice().sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
    .map((u) => `<option value="${u.sigla}">${esc(u.nome)}</option>`).join(""));
  const total = MUN.reduce((s, m) => s + m.n, 0);
  $("h-total").textContent = milhoes(total);
  if (D.ufs.length < 27) {
    const todas = ["RO","AC","AM","RR","PA","AP","TO","MA","PI","CE","RN","PB","PE","AL","SE","BA","MG","ES","RJ","SP","PR","SC","RS","MS","MT","GO","DF"];
    const faltam = todas.filter((s) => !D.ufs.some((u) => u.sigla === s));
    $("aviso").hidden = false;
    $("aviso").textContent = `Prévia parcial: faltam ${faltam.join(", ")}. Os totais do Brasil não incluem essas UFs.`;
  }
  legendaMapa();
  $("bi").setAttribute("aria-busy", "false");
  definir(lerHash(), { hist: false });
})();
