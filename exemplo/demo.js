// Demo do Candeia: formulário, busca de cidade, resultado e mapa. Sem dependência além do Leaflet,
// que é opcional: se ele não carregar, a consulta continua funcionando sem o mapa.
import { criarGeocodificador, prepararMunicipios } from "../src/index.js";

const STATUS = {
  verde: "Endereço encontrado",
  azul: "Encontrado com pequena incerteza",
  amarelo: "Aproximado",
  laranja: "Só a região provável",
  vermelho: "Não encontrado",
};
const METODO = {
  numero: "pelo número de porta", quadra_lote: "pela quadra e lote", lote: "pelo lote", quadra: "pela quadra",
  interpolacao: "por estimativa entre números vizinhos", eixo: "ao longo da rua, sem o número exato",
  cep: "pelo CEP", cruzamento: "pelo cruzamento de ruas",
};
const URL_MUNICIPIOS = "https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado";
// Cidades que funcionam antes de a lista do IBGE chegar (ou se ela falhar): as dos exemplos e algumas capitais.
const CIDADES_FIXAS = [
  ["Goiânia", "GO", "5208707"], ["São Paulo", "SP", "3550308"], ["Brasília", "DF", "5300108"],
  ["Rio de Janeiro", "RJ", "3304557"], ["Belo Horizonte", "MG", "3106200"], ["Palmas", "TO", "1721000"],
];

const $ = (id) => document.getElementById(id);
const f = $("f"), res = $("res"), ir = $("ir"), campoCidade = $("cidade"), lista = $("cidades");
const nf = new Intl.NumberFormat("pt-BR");
const nf1 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** Cria um elemento. Texto sempre entra como nó de texto: nada vindo do índice ou do usuário vira HTML. */
function h(tag, attrs, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, v === true ? "" : v);
  for (const c of filhos.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
const norm = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// ---------------------------------------------------------------- cidades

const cidade = (nome, uf, cod) => ({ nome, uf, cod, rotulo: `${nome} - ${uf}`, chave: norm(nome), chaveRotulo: norm(`${nome} ${uf}`) });
let cidades = CIDADES_FIXAS.map((c) => cidade(...c));
let nomeDe = new Map(cidades.map((c) => [c.cod, c.rotulo]));
let listaCompleta = null; // Promise<boolean> depois do primeiro pedido

/** Baixa a lista de municípios na primeira vez que o campo é usado, não na abertura da página. */
function carregarCidades() {
  listaCompleta ??= (async () => {
    dica("cidade", "Carregando a lista de cidades…");
    try {
      const r = await fetch(URL_MUNICIPIOS);
      if (!r.ok) throw new Error(String(r.status));
      const dados = await r.json();
      const novas = dados.map((m) => cidade(m["municipio-nome"], m["UF-sigla"], String(m["municipio-id"])));
      if (novas.length < 5000 || !novas[0].nome || !/^\d{7}$/.test(novas[0].cod)) throw new Error("formato inesperado");
      cidades = novas;
      nomeDe = new Map(novas.map((c) => [c.cod, c.rotulo]));
      dica("cidade", "");
      if (document.activeElement === campoCidade) abrirLista();
      return true;
    } catch {
      dica("cidade", "Lista de cidades indisponível agora. Digite o código IBGE de 7 dígitos.");
      listaCompleta = null; // a próxima consulta tenta de novo
      return false;
    }
  })();
  return listaCompleta;
}

function filtrar(texto) {
  const q = norm(texto);
  if (!q) return [];
  const achados = [];
  for (const c of cidades) {
    let nota;
    if (c.chave === q || c.chaveRotulo === q) nota = 0;
    else if (c.chaveRotulo.startsWith(q)) nota = 1;
    else if (c.chave.includes(" " + q)) nota = 2;
    else if (c.chave.includes(q)) nota = 3;
    else continue;
    achados.push([nota, c]);
  }
  achados.sort((a, b) => a[0] - b[0] || a[1].chave.length - b[1].chave.length || a[1].rotulo.localeCompare(b[1].rotulo, "pt-BR"));
  return achados.slice(0, 8).map((a) => a[1]);
}

/** Texto do campo → código IBGE. Aceita código, "Nome - UF" (com ou sem acento) ou nome que só exista uma vez. */
function resolverCidade(texto) {
  const t = texto.trim();
  if (/^\d{7}$/.test(t)) return { cod: t };
  const q = norm(t);
  if (!q) return { erro: "Informe a cidade." };
  const porRotulo = cidades.find((c) => c.chaveRotulo === q);
  if (porRotulo) return { cod: porRotulo.cod, rotulo: porRotulo.rotulo };
  const porNome = cidades.filter((c) => c.chave === q);
  if (porNome.length === 1) return { cod: porNome[0].cod, rotulo: porNome[0].rotulo };
  if (porNome.length > 1) return { erro: `Há ${porNome.length} cidades com esse nome. Escolha uma na lista.` };
  return { erro: "Cidade não reconhecida. Escolha uma na lista ou digite o código IBGE." };
}

let opcoes = [], ativa = -1;
function abrirLista() {
  opcoes = filtrar(campoCidade.value);
  // Um único resultado idêntico ao que está digitado não precisa de lista.
  if (!opcoes.length || (opcoes.length === 1 && opcoes[0].rotulo === campoCidade.value)) return fecharLista();
  ativa = -1;
  lista.replaceChildren(...opcoes.map((c, i) =>
    h("li", { role: "option", id: `cid-${i}`, "aria-selected": "false", "data-i": i }, h("span", null, c.nome), h("small", null, c.uf))));
  lista.hidden = false;
  campoCidade.setAttribute("aria-expanded", "true");
}
function fecharLista() {
  lista.hidden = true; ativa = -1;
  campoCidade.setAttribute("aria-expanded", "false");
  campoCidade.removeAttribute("aria-activedescendant");
}
function marcar(i) {
  ativa = (i + opcoes.length) % opcoes.length;
  [...lista.children].forEach((li, k) => li.setAttribute("aria-selected", String(k === ativa)));
  campoCidade.setAttribute("aria-activedescendant", `cid-${ativa}`);
  lista.children[ativa].scrollIntoView({ block: "nearest" });
}
function escolher(i) {
  campoCidade.value = opcoes[i].rotulo;
  dica("cidade", "");
  fecharLista();
}

campoCidade.addEventListener("focus", () => { carregarCidades(); campoCidade.select(); });
campoCidade.addEventListener("input", () => { carregarCidades(); dica("cidade", ""); abrirLista(); });
campoCidade.addEventListener("blur", fecharLista);
campoCidade.addEventListener("keydown", (ev) => {
  const aberta = !lista.hidden;
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    ev.preventDefault();
    if (!aberta) { abrirLista(); if (lista.hidden) return; }
    marcar(ativa + (ev.key === "ArrowDown" ? 1 : ativa < 0 ? 0 : -1));
  } else if (ev.key === "Enter" && aberta && ativa >= 0) {
    ev.preventDefault(); escolher(ativa);
  } else if (ev.key === "Escape" && aberta) {
    ev.preventDefault(); fecharLista();
  }
});
// pointerdown com preventDefault mantém o foco no campo; o clique escolhe.
lista.addEventListener("pointerdown", (ev) => ev.preventDefault());
lista.addEventListener("click", (ev) => {
  const li = ev.target.closest("li");
  if (li) { escolher(Number(li.dataset.i)); campoCidade.focus(); }
});

function dica(campo, texto, erro = false) {
  const p = $(`${campo}-msg`);
  p.textContent = texto;
  p.classList.toggle("erro", erro);
  if (erro) $(campo).setAttribute("aria-invalid", "true"); else $(campo).removeAttribute("aria-invalid");
}

$("frase").addEventListener("input", () => dica("frase", ""));
$("endereco").addEventListener("input", () => dica("endereco", ""));
$("cep").addEventListener("input", (ev) => {
  const d = ev.target.value.replace(/\D/g, "").slice(0, 8);
  ev.target.value = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
});

// ---------------------------------------------------------------- mapa

const temLeaflet = typeof L !== "undefined";
let mapa = null, camada = null;
if (temLeaflet) {
  mapa = L.map("mapa", { scrollWheelZoom: false }).setView([-14.5, -52], 4);
  // Roda do mouse só dá zoom depois de um clique no mapa: rolar a página não prende o cursor nele.
  mapa.on("focus", () => mapa.scrollWheelZoom.enable());
  mapa.on("blur", () => mapa.scrollWheelZoom.disable());
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(mapa);
  camada = L.layerGroup().addTo(mapa);
} else {
  const m = $("mapa");
  m.classList.add("mapa-fora");
  m.append(h("p", null, "O mapa não carregou. A consulta funciona mesmo assim: o resultado traz a coordenada e um link para abrir em outro mapa."));
}

const corDe = (status) => getComputedStyle(document.documentElement).getPropertyValue(`--st-${status}`).trim() || "#888";

function desenhar(r) {
  if (!mapa) return;
  camada.clearLayers();
  if (!r.coord) return;
  const p = [r.coord.lat, r.coord.lon], cor = corDe(r.status);
  const fundo = getComputedStyle(document.documentElement).getPropertyValue("--card").trim() || "#fff";
  // Círculo só quando existe margem medida: desenhar um raio mínimo sugeriria uma incerteza que o motor não informou.
  if (r.raio >= 5) L.circle(p, { radius: r.raio, color: cor, weight: 1.5, fillOpacity: 0.12, interactive: false }).addTo(camada);
  L.circleMarker(p, { radius: 8, color: fundo, weight: 2.5, fillColor: cor, fillOpacity: 1, interactive: false }).addTo(camada);
  mapa.invalidateSize();
  if (r.status === "vermelho" || r.raio == null) mapa.setView(p, r.status === "vermelho" ? 12 : 16);
  else mapa.fitBounds(L.latLng(p).toBounds(Math.max(2.4 * r.raio, 220)), { maxZoom: 18, padding: [24, 24] });
}

/** Pinos numerados das opções de uma frase, com a margem só da escolhida. `enquadrar`: true mostra todas. */
function desenharOpcoes(lista, escolhida, aoEscolher, enquadrar) {
  if (!mapa) return;
  camada.clearLayers();
  if (!lista.length) return;
  mapa.invalidateSize();
  const cor = corDe("azul");
  lista.forEach((o, i) => {
    const p = [o.coord.lat, o.coord.lon], ativa = i === escolhida;
    if (ativa && o.raio >= 5) L.circle(p, { radius: o.raio, color: cor, weight: 1.5, fillOpacity: 0.12, interactive: false }).addTo(camada);
    // Fora da ordem de tabulação: a lista de resultados tem um botão para cada pino.
    L.marker(p, { icon: L.divIcon({ className: ativa ? "pino-num ativo" : "pino-num", html: String(i + 1), iconSize: [28, 28] }),
      keyboard: false, title: tituloDe(o), zIndexOffset: ativa ? 1000 : 0 }).on("click", () => aoEscolher(i)).addTo(camada);
  });
  const o = lista[escolhida];
  if (o && !enquadrar) mapa.fitBounds(L.latLng(o.coord.lat, o.coord.lon).toBounds(Math.max(2.4 * (o.raio || 0), 220)), { maxZoom: 18, padding: [24, 24] });
  else mapa.fitBounds(L.latLngBounds(lista.map((x) => [x.coord.lat, x.coord.lon])), { maxZoom: 16, padding: [36, 36] });
}

// ---------------------------------------------------------------- consulta

let geo = null, baseAtual = null, rede = { arquivos: 0, bytes: 0 }, rodada = 0;
let redesenhar = null; // refaz o desenho do mapa com as cores do tema atual
const hist = [];

/** Cria o geocodificador para a URL do campo Avançado, se ela mudou. false: URL inválida, já avisado. */
function prepararGeo() {
  const base = $("base").value.trim();
  if (base === baseAtual) return true;
  try { geo = criarGeocodificador({ base, fetch: fetchContado }); baseAtual = base; return true; }
  catch { mostrarErro("Índice não informado", "Preencha a URL do índice em Avançado."); return false; }
}

/** fetch que conta arquivos e bytes baixados, para mostrar o custo de rede de cada consulta. */
async function fetchContado(url) {
  const resp = await fetch(url);
  if (!resp.ok) return resp;
  const corpo = await resp.arrayBuffer();
  rede.arquivos++; rede.bytes += corpo.byteLength;
  return new Response(corpo, { status: resp.status, headers: resp.headers });
}

const tamanho = (b) => (b >= 1e6 ? `${nf1.format(b / 1e6)} MB` : `${nf.format(Math.max(1, Math.round(b / 1e3)))} kB`);
const margem = (raio) => (raio == null ? "não estimada"
  : raio < 1 ? "0 m, sem dispersão no cadastro"
  : raio < 1000 ? `${nf.format(Math.round(raio))} m` : `${nf1.format(raio / 1000)} km`);
const pct = (x) => (x == null ? "—" : `${Math.round(100 * x)}%`);

function ocupado(sim, texto) {
  ir.setAttribute("aria-busy", String(sim));
  ir.firstChild.textContent = (sim ? texto : "Localizar") + " ";
}

f.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (ir.getAttribute("aria-busy") === "true") return;
  fecharLista();
  if (modo() === "frase") return consultarFrase();
  const d = Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, String(v).trim()]));

  if (!d.endereco) { dica("endereco", "Informe o endereço.", true); $("endereco").focus(); return; }
  let cid = resolverCidade(d.cidade);
  if (cid.erro && d.cidade) {
    // O nome pode simplesmente ainda não ter chegado: espera a lista completa antes de recusar.
    ocupado(true, "Carregando cidades…");
    await carregarCidades();
    cid = resolverCidade(d.cidade);
    ocupado(false);
  }
  if (cid.erro) { dica("cidade", cid.erro, true); campoCidade.focus(); return; }
  dica("cidade", "");
  if (cid.rotulo) { campoCidade.value = cid.rotulo; d.cidade = cid.rotulo; }

  if (!prepararGeo()) return;
  const esta = ++rodada;
  rede = { arquivos: 0, bytes: 0 };
  ocupado(true, "Procurando…");
  const t0 = performance.now();
  try {
    const r = await geo.geocodificar(d.endereco, { municipio: cid.cod, bairro: d.bairro, cep: d.cep });
    if (esta !== rodada) return;
    mostrar({ r, ms: Math.round(performance.now() - t0), rede: { ...rede } });
    (redesenhar = () => desenhar(r))();
    lembrar({ modo: "campos", cidade: d.cidade, endereco: d.endereco, bairro: d.bairro, cep: d.cep }, r.status);
  } catch (e) {
    if (esta !== rodada) return;
    const msg = String(e?.message || e);
    if (/não está no manifesto/.test(msg)) mostrarErro("Cidade fora do índice", `O município ${cid.cod} não existe nesta versão do índice.`);
    else if (e instanceof TypeError) mostrarErro("Sem acesso ao índice", "Não foi possível baixar o arquivo da cidade. Verifique a conexão e tente de novo.");
    else mostrarErro("A consulta falhou", msg);
  } finally {
    ocupado(false);
    aoResultado();
  }
});

/** Traz a resposta para a tela quando ela caiu abaixo da dobra: no celular rola até o mapa (o
 *  resultado vem logo abaixo); em tela larga alinha o palco ao topo, com o mapa fixo ao lado. */
function aoResultado() {
  const estreita = matchMedia("(max-width: 56em)").matches;
  const alvo = document.querySelector(estreita ? ".mapa-caixa" : ".palco");
  const topoRes = res.getBoundingClientRect().top;
  if (!estreita && topoRes < innerHeight * 0.6) return;
  const suave = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  alvo.scrollIntoView({ behavior: suave ? "smooth" : "auto", block: "start" });
}

function mostrarErro(titulo, detalhe) {
  redesenhar = null;
  camada?.clearLayers();
  res.replaceChildren(h("div", { class: "alerta" }, h("b", null, titulo), h("span", null, detalhe)));
}

function mostrar({ r, ms, rede: custo }) {
  const falhou = r.metodo === "falha" || !METODO[r.metodo];
  const sub = falhou
    ? h("p", { class: "res-sub" }, r.status === "vermelho" ? "A rua não foi encontrada na base. O ponto no mapa é o centro da cidade." : `Método: ${r.metodo || "não informado"}.`)
    : h("p", { class: "res-sub" }, "Localizado ", h("b", null, METODO[r.metodo]), ".");

  const fato = (rotulo, valor, classe) => h("div", { class: classe?.includes("largo") ? "largo" : null },
    h("dt", null, rotulo), h("dd", { class: classe?.includes("cod") ? "cod" : null }, valor));
  const semelhanca = r.viaScore != null && r.viaScore < 1 ? ` (semelhança ${Math.round(100 * r.viaScore)}%)` : "";
  const coord = r.coord ? `${r.coord.lat.toFixed(6)}, ${r.coord.lon.toFixed(6)}` : null;
  const fatos = h("dl", { class: "fatos" },
    fato("Margem", margem(r.raio)),
    fato("Tempo", `${nf.format(ms)} ms`),
    fato("Rua reconhecida", r.viaKey ? `${r.viaKey}${semelhanca}` : "nenhuma", "cod"),
    fato("Coordenada", coord ?? "sem coordenada", "cod"),
    fato("Baixado nesta consulta", custo.arquivos
      ? `${custo.arquivos} ${custo.arquivos === 1 ? "arquivo" : "arquivos"}, ${tamanho(custo.bytes)}`
      : "nada: os arquivos já estavam na memória", "largo"),
    r.motivo ? fato("Como o motor decidiu", r.motivo, "largo") : null);

  const confia = r.confianca && h("p", { class: "confia" }, "Em testes com respostas iguais a esta, ",
    h("b", null, pct(r.confianca.ate100m)), " ficaram a até 100 m do ponto certo e ",
    h("b", null, pct(r.confianca.acima1km)), " a mais de 1 km.");

  res.replaceChildren(h("div", { "data-status": r.status },
    h("div", { class: "res-topo" }, h("span", { class: "bola", "aria-hidden": "true" }),
      h("div", null, h("p", { class: "res-titulo" }, STATUS[r.status] || r.status), sub)),
    fatos, confia, r.coord ? acoesDe(r.coord) : null));
}

/** Copiar a coordenada e abrir em outro mapa. */
function acoesDe({ lat, lon }) {
  const coord = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  const copiar = h("button", { class: "btn pequeno", type: "button" }, "Copiar coordenada");
  copiar.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(coord); copiar.textContent = "Copiada"; }
    catch { copiar.textContent = "Não foi possível copiar"; }
    setTimeout(() => { copiar.textContent = "Copiar coordenada"; }, 1800);
  });
  return h("div", { class: "acoes" }, copiar,
    h("a", { class: "btn pequeno", target: "_blank", rel: "noopener", href: `https://www.google.com/maps?q=${lat},${lon}` }, "Google Maps"),
    h("a", { class: "btn pequeno", target: "_blank", rel: "noopener",
      href: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}` }, "OpenStreetMap"));
}

// ---------------------------------------------------------------- busca por frase

const MAX_NA_LISTA = 60; // "rua 8" em Goiânia são dezenas: o mapa mostra todas, a lista rola
const modo = () => f.elements.modo.value;
let leitor = null; // Promise<{ buscarEndereco, modelo }>: 306 KB que só quem usa a frase baixa
let municipios = null; // { base, lista } de prepararMunicipios, para o índice em uso

function carregarLeitor() {
  leitor ??= (async () => {
    const [{ buscarEndereco, carregarModelo }, resp] = await Promise.all([
      import("../src/interprete.js"), fetch(new URL("../modelo/linguagem.json", import.meta.url))]);
    if (!resp.ok) throw new Error(`modelo respondeu ${resp.status}`);
    return { buscarEndereco, modelo: carregarModelo(await resp.json()) };
  })().catch((e) => { leitor = null; throw e; });
  return leitor;
}

/** Municípios que a frase pode citar: os do IBGE que existem neste índice. Entre homônimos, o de mais
 *  endereços vem primeiro. Município criado depois do Censo não está no índice e derrubaria a busca. */
async function carregarMunicipios() {
  if (municipios?.base === baseAtual) return municipios.lista;
  const base = baseAtual;
  const [ok, resp] = await Promise.all([carregarCidades(), fetchContado(`${base.replace(/\/?$/, "/")}manifesto.json`)]);
  if (!ok) return null;
  if (!resp.ok) throw new Error(`O índice respondeu ${resp.status}.`);
  const noIndice = (await resp.json()).municipios || {};
  const lista = prepararMunicipios(cidades.filter((c) => noIndice[c.cod])
    .map((c) => ({ cod: c.cod, nome: c.nome, uf: c.uf, tamanho: noIndice[c.cod].entradas || 0 })));
  municipios = { base, lista };
  return lista;
}

async function consultarFrase() {
  const frase = $("frase").value.trim().replace(/\s+/g, " ");
  if (!frase) { dica("frase", "Escreva o endereço.", true); $("frase").focus(); return; }
  if (!prepararGeo()) return;
  const esta = ++rodada;
  rede = { arquivos: 0, bytes: 0 };
  ocupado(true, leitor && municipios ? "Procurando…" : "Preparando a leitura…");
  try {
    const [{ buscarEndereco, modelo }, lista] = await Promise.all([carregarLeitor(), carregarMunicipios()]);
    if (!lista) return mostrarErro("Lista de cidades indisponível", "O site do IBGE não respondeu, e sem a lista não dá para reconhecer a cidade na frase. Tente de novo em instantes ou use a busca em campos.");
    ocupado(true, "Procurando…");
    const t0 = performance.now();
    const r = await buscarEndereco(geo, frase, { modelo, municipios: lista, max: MAX_NA_LISTA });
    if (esta !== rodada) return;
    mostrarFrase(r, Math.round(performance.now() - t0), { ...rede });
    lembrar({ modo: "frase", frase }, null);
  } catch (e) {
    if (esta !== rodada) return;
    if (e instanceof TypeError) mostrarErro("Sem conexão com os arquivos", "Não foi possível baixar o que a busca precisa. Verifique a conexão e tente de novo.");
    else mostrarErro("A consulta falhou", String(e?.message || e));
  } finally {
    ocupado(false);
    aoResultado();
  }
}

const MINUSCULAS = new Set(["de", "da", "do", "das", "dos", "e"]);
const ROMANO = /^(?:i{1,3}|iv|vi{0,3}|ix|xi{0,3})$/;
const nomeProprio = (s) => String(s || "").split(" ").map((p, i) => (i && MINUSCULAS.has(p) ? p : ROMANO.test(p) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1))).join(" ");
const tituloDe = (o) => (o.rua ? nomeProprio(o.rua) : "Região do CEP");
const lugarDe = (o) => [o.bairros.slice(0, 2).map(nomeProprio).join(" / "), nomeDe.get(o.municipio) || o.municipio].filter(Boolean).join(", ");
const comoAchou = (o) => (METODO[o.metodo] ? `Localizado ${METODO[o.metodo]}` : "Ponto aproximado");

function mostrarFrase(r, ms, custo) {
  const c = r.campos, todas = r.opcoes, empatadas = r.perguntar ? todas.filter((o) => o.empatada) : [];
  const principais = empatadas.length ? empatadas : todas.slice(0, 1), outras = todas.filter((o) => !principais.includes(o));
  const m = principais[0], n = r.empatadas || 0;

  let titulo, sub;
  if (!m) {
    const falta = !c.rua && c.cidade ? "rua" : r.falta; // só o nome da cidade: o que falta é a rua
    titulo = falta === "cidade" ? "Falta a cidade" : c.rua ? "Rua não encontrada" : "Falta a rua";
    sub = falta === "cidade" ? "Escreva também a cidade, por exemplo “rua 8, Goiânia”."
      : c.rua ? "Nenhuma rua com esse nome apareceu no cadastro da cidade. Confira a grafia ou tente a busca em campos." : "Não deu para reconhecer o nome da rua. Escreva a rua e a cidade.";
  } else if (empatadas.length === 1) { // achou, mas a cidade lida pode ser o fim do nome da rua
    titulo = "Confira a cidade";
    sub = `A frase foi lida como cidade de ${nomeDe.get(m.municipio) || m.municipio}. Se não for essa, escreva a cidade e o estado.`;
  } else if (empatadas.length) {
    titulo = `${nf.format(n)} lugares possíveis`;
    sub = { bairro: "Escolha um na lista ou acrescente o bairro à frase.", cidade: "Escolha um na lista ou acrescente a cidade e o estado à frase.",
      rua: "O nome da rua está incompleto. Escolha uma na lista ou escreva o nome inteiro." }[r.falta] || "Escolha um na lista.";
  } else {
    titulo = !m.rua ? "Só a região do CEP" : m.viaScore < 0.92 ? "Rua de nome parecido" : m.cruzamentoConfere ? "Esquina encontrada" : m.numeroConfere ? "Endereço encontrado" : "Rua encontrada";
    sub = `${comoAchou(m)}.`;
  }

  // O que foi escrito e não se confirmou no lugar encontrado.
  const avisos = [];
  if (r.ignorado?.length) avisos.push(["Ficou fora da busca: ", r.ignorado.map((x) => `“${x}”`).join(", "), "."]);
  if (m && !empatadas.length) {
    if (c.bairro && !m.bairroConfere) avisos.push(["O bairro escrito, ", nomeProprio(c.bairro), ", não foi confirmado nesta rua."]);
    if (/\d/.test(c.numero) && !m.numeroConfere && !m.cruzamentoConfere) avisos.push(["O número ", c.numero, " não está no cadastro desta rua."]);
  }

  // Cidade com homônimas e sem estado: a busca abre só as maiores, então a certa pode ter ficado de fora.
  const lida = cidades.find((x) => x.cod === (m ? m.municipio : c.municipios[0]));
  const homonimas = !c.uf && c.municipios.length > 1 && lida ? cidades.filter((x) => x.chave === lida.chave).length : 0;
  if (homonimas > 1) avisos.push([`Há ${homonimas} cidades chamadas `, lida.nome, ". Escreva também o estado."]);

  const cidadeLida = c.cidade || (c.municipios.length === 1 ? nomeDe.get(c.municipios[0]) : "");
  const lido = [["Rua", nomeProprio(c.rua)], ["Esquina com", nomeProprio(c.cruzamento)], ["Número", c.numero === "sn" ? "S/N" : c.numero], ["Complemento", c.complemento],
    ["Bairro", nomeProprio(c.bairro)], ["Cidade", nomeProprio(cidadeLida)], ["Estado", c.uf?.toUpperCase()], ["CEP", c.cep]].filter((x) => x[1]);

  const itens = []; // na ordem de `visiveis`: { botao, detalhe }
  const visiveis = [...principais, ...outras];
  let escolhida = empatadas.length ? -1 : 0;
  const item = (o) => {
    const i = itens.length;
    const botao = h("button", { type: "button", class: "opcao", "aria-expanded": "false" },
      h("span", { class: "num", "aria-hidden": "true" }, String(i + 1)),
      h("span", { class: "txt" }, h("b", null, tituloDe(o)), h("small", null, lugarDe(o))));
    const verMapa = temLeaflet && h("button", { type: "button", class: "btn pequeno so-estreita" }, "Ver no mapa");
    if (verMapa) verMapa.addEventListener("click", aoResultado);
    const acoes = acoesDe(o.coord);
    if (verMapa) acoes.prepend(verMapa);
    const detalhe = h("div", { class: "opcao-det", hidden: true }, h("p", null, `${comoAchou(o)}. Margem: ${margem(o.raio)}.`), acoes);
    botao.addEventListener("click", () => selecionar(escolhida === i ? -1 : i));
    itens.push({ botao, detalhe });
    return h("li", null, botao, detalhe);
  };
  const marcarNaLista = (i) => {
    escolhida = i;
    itens.forEach((x, k) => { x.botao.setAttribute("aria-expanded", String(k === i)); x.detalhe.hidden = k !== i; });
  };
  const noMapa = (todas = escolhida < 0) => { // as alternativas fracas só aparecem no mapa quando a lista delas está aberta
    const lista = extra?.open ? visiveis : principais;
    desenharOpcoes(lista, escolhida, (i) => { selecionar(i); itens[i].botao.scrollIntoView({ block: "nearest" }); }, todas);
  };
  const selecionar = (i) => { marcarNaLista(i); noMapa(); };

  const listaPrincipal = principais.length ? h("ul", { class: "opcoes" }, principais.map(item)) : null;
  const extra = outras.length ? h("details", { class: "outras" },
    h("summary", null, outras.length === 1 ? "Outra possibilidade, menos provável" : `Outras ${outras.length} possibilidades, menos prováveis`),
    h("ul", { class: "opcoes" }, outras.map(item))) : null;
  extra?.addEventListener("toggle", () => { if (!extra.open && escolhida >= principais.length) marcarNaLista(empatadas.length ? -1 : 0); noMapa(extra.open || escolhida < 0); });

  res.replaceChildren(h("div", null,
    h("p", { class: "res-titulo" }, titulo), h("p", { class: "res-sub" }, sub),
    n > principais.length && empatadas.length ? h("p", { class: "res-sub" }, `A lista mostra os ${principais.length} primeiros.`) : null,
    avisos.length ? h("ul", { class: "avisos" }, avisos.map((a) => h("li", null, a[0], h("b", null, a[1]), a[2]))) : null,
    listaPrincipal, extra,
    lido.length ? [h("h3", { class: "rotulo entendido" }, "O que foi entendido"),
      h("dl", { class: "fatos" }, lido.map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v))))] : null,
    h("p", { class: "confia" }, `${nf.format(ms)} ms. `, custo.arquivos
      ? `Baixado do índice: ${custo.arquivos} ${custo.arquivos === 1 ? "arquivo" : "arquivos"}, ${tamanho(custo.bytes)}.` : "Nada baixado do índice: os arquivos já estavam na memória.")));
  if (escolhida >= 0 && m) marcarNaLista(escolhida);
  (redesenhar = () => noMapa())();
}

/** Mostra os campos do modo escolhido. O endereço da página guarda o modo: #frase abre direto na frase. */
function trocarModo(novo) {
  f.elements.modo.value = novo;
  document.querySelectorAll("[data-modo]:not(.tema button)").forEach((e) => { e.hidden = e.dataset.modo !== novo; });
}
f.addEventListener("change", (ev) => {
  if (ev.target.name !== "modo") return;
  trocarModo(modo());
  history.replaceState(null, "", modo() === "frase" ? "#frase" : location.pathname + location.search);
});
$("frase").addEventListener("focus", () => { carregarCidades(); carregarLeitor().catch(() => {}); }); // adianta o download
$("frase").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); f.requestSubmit(); }
});
const modoDoLink = () => { if (location.hash === "#frase") trocarModo("frase"); };
addEventListener("hashchange", modoDoLink);
trocarModo(modo()); // o navegador pode ter restaurado a escolha ao voltar para a página
modoDoLink();

// ---------------------------------------------------------------- consultas da sessão

function lembrar(d, status) {
  const igual = (a) => ["modo", "frase", "cidade", "endereco", "bairro", "cep"].every((k) => (a.d[k] || "") === (d[k] || ""));
  const i = hist.findIndex(igual);
  if (i >= 0) hist.splice(i, 1);
  hist.unshift({ d, status });
  hist.length = Math.min(hist.length, 12);
  $("hist-bloco").hidden = hist.length < 2;
  $("hist").replaceChildren(...hist.map((x, k) => h("li", null,
    h("button", { type: "button", "data-i": k, "data-status": x.status, title: x.status ? STATUS[x.status] || x.status : "Busca por frase" },
      h("span", { class: "bola", "aria-hidden": "true" }),
      h("span", { class: "txt" }, x.d.frase || x.d.endereco, " ", x.d.frase ? null : h("small", null, `· ${x.d.cidade}`))))));
}

function preencher(d) {
  if (d.frase) { trocarModo("frase"); $("frase").value = d.frase; dica("frase", ""); }
  else {
    trocarModo("campos");
    for (const k of ["cidade", "endereco", "bairro", "cep"]) $(k).value = d[k] || "";
    dica("cidade", ""); dica("endereco", "");
  }
  f.requestSubmit();
}
$("hist").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (b) preencher(hist[Number(b.dataset.i)].d);
});
document.querySelector(".exemplos").addEventListener("click", (ev) => {
  const b = ev.target.closest(".chip");
  if (b) preencher(b.dataset);
});

// Troca de tema (sistema ou seletor, via tema.js) com um resultado na tela: redesenha o ponto com as cores do tema novo.
document.addEventListener("themechange", () => redesenhar?.());
