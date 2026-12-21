import { ts } from "./common.js";

// Gemeinsamer Tisch ohne feste Plätze (Roulette, Crash).
// Wer die Seite offen hat und ein Profil besitzt, ist "anwesend". Einer der Anwesenden
// spielt automatisch den Croupier (Host) und führt die Runden; fällt er weg, übernimmt ein anderer.

export async function openRoom({ sb, game, me, hasProfile, onChange, hostStep, tickMs = 400 }) {
  let row = null;
  let S = {};
  let offset = 0;
  let present = [];
  let lastWrite = 0;
  let busy = false;
  const settled = new Set();
  const now = () => Date.now() + offset;

  try {
    const t0 = Date.now();
    const { data } = await sb.rpc("bj_now");
    const t1 = Date.now();
    if (typeof data === "number") offset = Math.round(data - (t0 + t1) / 2);
  } catch { /* lokale Uhr reicht */ }

  function setRow(r) {
    if (!r || (row && r.version < row.version)) return;
    row = r;
    S = r.state || {};
    onChange();
  }
  async function refreshState() {
    const { data, error } = await sb.from("casino_state").select("*").eq("id", game).maybeSingle();
    if (error) throw error;
    if (data) setRow(data);
  }
  async function refreshPresent() {
    const { data } = await sb.from("casino_present").select("*").eq("game", game);
    if (data) { present = data; onChange(); }
  }
  async function heartbeat() {
    if (!hasProfile()) return;
    // Ohne eigene Uhrzeit: die Datenbank setzt "zuletzt gesehen" selbst (falsch gehende PC-Uhren stören so nicht)
    await sb.from("casino_present").upsert({ game, pid: me }, { onConflict: "game,pid" });
  }
  const isHere = (pid) => present.some((p) => p.pid === pid && now() - ts(p.last_seen) < 30000);
  const isHost = () => row?.host === me && hasProfile();

  async function checkHost() {
    if (!hasProfile() || !row) return;
    const stale = row.updated_at && now() - ts(row.updated_at) > 10000;
    if (!row.host || !isHere(row.host) || (stale && row.host !== me)) {
      const { data } = await sb.rpc("casino_takeover", { p_game: game, p_id: me });
      if (data) setRow(data);
    }
  }

  async function hostTick() {
    if (busy || !isHost()) return;
    busy = true;
    try {
      const t = now();
      const st = JSON.parse(JSON.stringify(S || {}));
      st.done = st.done || [];
      let changed = false;
      let fresh = [];
      if (st.round) {
        const { data } = await sb.from("casino_actions").select("*").eq("game", game).eq("round", st.round).order("created_at");
        fresh = (data || []).filter((a) => !st.done.includes(a.id));
        fresh.forEach((a) => st.done.push(a.id));
        if (fresh.length) changed = true;
      }
      if (await hostStep(st, fresh, t)) changed = true;
      if (changed || Date.now() - lastWrite > 4000) {
        st.beat = (st.beat || 0) + 1;
        const { data } = await sb.from("casino_state").update({ state: st, version: row.version + 1 })
          .eq("id", game).eq("version", row.version).eq("host", me).select().maybeSingle();
        lastWrite = Date.now();
        if (data) setRow(data); else await refreshState();
      }
      if (S.settle && S.settleRound && !settled.has(S.settleRound)) {
        settled.add(S.settleRound);
        await sb.rpc("bj_settle", { p_round: S.settleRound, p_deltas: S.settle });
      }
    } catch (e) {
      console.error(e);
    } finally {
      busy = false;
    }
  }

  async function act(type, amount, data) {
    if (!S.round) return false;
    const { error } = await sb.from("casino_actions").insert({ game, round: S.round, pid: me, type, amount: amount ?? null, data: data ?? null });
    if (error) console.error(error);
    if (!error && isHost()) hostTick();
    return !error;
  }

  await refreshState();
  await refreshPresent();
  await heartbeat();

  sb.channel("room-" + game)
    .on("postgres_changes", { event: "*", schema: "public", table: "casino_state", filter: "id=eq." + game }, (p) => setRow(p.new))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "casino_actions", filter: "game=eq." + game }, () => { if (isHost()) hostTick(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "casino_present", filter: "game=eq." + game }, () => refreshPresent())
    .subscribe();

  setInterval(() => refreshState().catch(() => {}), 3000);
  setInterval(refreshPresent, 10000);
  setInterval(heartbeat, 10000);
  setInterval(checkHost, 2000);
  setInterval(() => { if (isHost()) hostTick(); }, tickMs);
  checkHost();

  // Für den ersten Einsatz: anwesend melden, ggf. Croupier werden und warten, bis eine Runde offen ist
  async function join() {
    await heartbeat();
    await refreshPresent();
    for (let i = 0; i < 25 && (!S.round || !row?.host); i++) {
      await checkHost();
      if (isHost()) await hostTick();
      if (S.round && row?.host) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return Boolean(S.round);
  }

  return {
    get state() { return S; },
    join,
    get row() { return row; },
    now, isHost, act, heartbeat,
    presentIds: () => present.filter((p) => now() - ts(p.last_seen) < 30000).map((p) => p.pid)
  };
}
