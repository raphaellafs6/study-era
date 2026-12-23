/* Print da questão: fotografa a tela como ela está e recorta a questão.
   Passivo: não rola, não clica, não faz pedidos ao Gran/Tec. Questão maior que a tela é juntada em partes, conforme a pessoa rola. */

const JUNTAR_ATE_MS = 10 * 60 * 1000;

/* A parte nova continua a anterior? (mesma questão, mesmo tamanho, sem buraco no meio) */
export function podeJuntar(ant, novo, agora) {
  if (!ant || ant.key !== novo.key || agora - ant.ts > JUNTAR_ATE_MS) return false;
  if (ant.a <= 2 && ant.b >= ant.h - 2) return false; // já estava completa: começa outra
  if (ant.w !== novo.w || Math.abs(ant.h - novo.h) > 3 || Math.abs(ant.k - novo.k) > 0.01) return false;
  return novo.a <= ant.b + 1 && novo.b >= ant.a - 1;
}

/* "" = completa; senão, para que lado falta */
export function oQueFalta(p) {
  const cima = p.a > 2, baixo = p.b < p.h - 2;
  return cima && baixo ? "ambos" : cima ? "cima" : baixo ? "baixo" : "";
}

async function paraDataUrl(canvas) {
  const buf = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
  return "data:image/png;base64," + btoa(s);
}
async function paraBitmap(dataUrl) {
  return createImageBitmap(await (await fetch(dataUrl)).blob());
}

export async function fazerPrint(tab) {
  if (!tab || tab.id == null) return { ok: false, error: "Abra uma questão no Gran Questões ou Tec Concursos." };
  if (!tab.active) return { ok: false, error: "Deixe a aba da questão aberta na frente e tente de novo." };
  let m;
  try {
    m = await chrome.tabs.sendMessage(tab.id, { type: "PRINT_AREA" });
  } catch (_) {
    return { ok: false, error: "Abra uma questão no Tec ou no Gran. Se já estiver nela, recarregue a página (F5) e tente de novo." };
  }
  if (!m || !m.ok) return { ok: false, error: (m && m.error) || "Não encontrei a questão." };
  let foto;
  try {
    foto = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (e) {
    const cota = /MAX_CAPTURE/i.test(String(e && e.message));
    return cota ? { ok: false, error: "Muito rápido. Tente de novo em um segundo." } : { ok: false, liberar: true, error: "O Chrome ainda não liberou o print nesta aba." };
  }
  const img = await paraBitmap(foto);
  const k = img.width / m.vw;
  const novo = { key: m.key, k, w: Math.round(m.width * k), h: m.height, a: m.from - m.top, b: m.to - m.top, ts: Date.now() };
  const ant = (await chrome.storage.session.get(["print"])).print;
  const junta = podeJuntar(ant, novo, Date.now());
  const a = junta ? Math.min(ant.a, novo.a) : novo.a;
  const b = junta ? Math.max(ant.b, novo.b) : novo.b;
  const cv = new OffscreenCanvas(novo.w, Math.max(1, Math.round((b - a) * k)));
  const c = cv.getContext("2d");
  c.fillStyle = "#fff";
  c.fillRect(0, 0, cv.width, cv.height);
  if (junta) c.drawImage(await paraBitmap(ant.png), 0, Math.round((ant.a - a) * k));
  const alt = Math.round((novo.b - novo.a) * k);
  c.drawImage(img, Math.round(m.left * k), Math.round(m.from * k), novo.w, alt, 0, Math.round((novo.a - a) * k), novo.w, alt);
  const print = Object.assign(novo, { a, b, png: await paraDataUrl(cv) });
  try {
    await chrome.storage.session.set({ print });
  } catch (_) {
    await chrome.storage.session.remove("print"); // grande demais para guardar: o print sai, só não dá para juntar
  }
  return { ok: true, png: print.png, falta: oQueFalta(print), partes: junta };
}
