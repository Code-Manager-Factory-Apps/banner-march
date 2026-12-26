import { fresh, load, save, economy, ending } from './shared/state.js';
import { order, move, recruit, apply, beginTurn, nextAI, forecast, auto } from './features/campaign/index.js';
import { render as renderMap } from './features/map/index.js';
import { draw as drawCard, inspect, play, hand } from './features/cards/index.js';
import { create, mount, step, thumbnail } from './features/battle/index.js';
import { show, dialog, coach } from './features/ui/index.js';
import { on } from './shared/events.js';
import { cue, isMuted, toggleMute } from './features/audio/index.js';

const practice = { from: 2, to: 5, n: 6, d: 5, terrain: 'plains', side: 'player', against: 'enemy' };
const el = (id) => document.getElementById(id);
let state = null;
let battle = null;
let battleCleanup = null;
let previewMode = false;
let pendingResult = null;
let suspended = null;
let chooserOrder = null;
let aiTimer = 0;
let raf = 0;
let lastFrame = 0;
let gameGeneration = 0;


function campaignSave() { if (state && !previewMode) save(state); }
function log(message) {
  if (!state) return;
  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  state.log.unshift(`${stamp} · ${message}`);
  state.log = state.log.slice(0, 30);
}
function cleanupBattle() {
  if (battleCleanup) battleCleanup();
  battleCleanup = null;
  if (raf) cancelAnimationFrame(raf);
  raf = 0; lastFrame = 0;
  el('field').hidden = true;
  el('field').replaceChildren();
}
function resetRuntime() {
  gameGeneration += 1;
  clearTimeout(aiTimer);
  cleanupBattle();
  battle = null; pendingResult = null; chooserOrder = null;
}
function updateMenu() {
  el('continue').hidden = !localStorage.getItem('bannerMarchSave');
  el('mute').textContent = isMuted() ? '♫̸' : '♫';
  el('mute').setAttribute('aria-label', isMuted() ? 'Turn sound on' : 'Mute sound');
}
function paint() {
  if (!state) return;
  renderMap(el('mapHost'), state);
  el('game').inert = state.phase !== 'map';
  el('statusLine').textContent = '';
  hand(el('hand'), state, null, 'player', state.selected);
  show(el('ui'), state, battle, pendingResult);
  el('continue').hidden = !localStorage.getItem('bannerMarchSave');
}
function startCampaign(continueCampaign = false) {
  resetRuntime();
  previewMode = false;
  state = continueCampaign ? load() : fresh();
  const end = ending(state);
  state.phase = end ? 'ended' : state.phase === 'ai' ? 'ai' : 'map';
  el('menu').classList.add('off'); el('game').classList.add('on');
  campaignSave(); paint(); cue('select');
  setCoach(state.phase === 'map' ? state.coach : 3);
  if (end) dialog(el('modal'), 'ending', { outcome: end });
  if (state.phase === 'ai') runAI(gameGeneration);
}
function setCoach(step) {
  state.coach = step;
  el('coach').hidden = step >= 3;
  coach(el('coach'), step);
  campaignSave();
}
function closeDialog() {
  dialog(el('modal'), 'close');
  chooserOrder = null;
}
function beginOrder(from, to, count, mode = null) {
  if (state?.phase !== 'map' || previewMode || state.regions[from]?.owner !== 'player') return;
  const result = order(state, from, to, count);
  if (typeof result === 'string') { dialog(el('modal'), 'notice', { text: result }); return; }
  if (state.coach < 3) setCoach(2);
  if (result.side === result.against) {
    const error = move(state, result);
    if (error) return dialog(el('modal'), 'notice', { text: error });
    campaignSave(); paint(); cue('march');
    return;
  }
  chooserOrder = result;
  if (mode === 'auto') resolveAuto();
  else if (mode === 'battle') startBattle('campaign', result);
  else dialog(el('modal'), 'chooser', { state, order: result, forecast: forecast(result) });
}
function resolveAuto() {
  if (!chooserOrder) return;
  presentResult(auto(chooserOrder));
}
function presentResult(result) {
  pendingResult = result;
  state.phase = 'result';
  el('coach').hidden = true;
  cue(result.won === (result.order.side === 'player') ? 'win' : 'loss');
  dialog(el('modal'), 'result', { result, isPreview: previewMode, state });
}
function startBattle(kind = 'preview', givenOrder = null) {
  if (battle || pendingResult) return;
  if (kind === 'preview') {
    if (state && (state.phase !== 'map' || !el('modal').hidden)) return;
    suspended = state;
    previewMode = true;
    state = fresh();
    state.enemyCards = ['Stone Guard'];
    givenOrder = practice;
    el('menu').classList.add('off');
    el('game').classList.remove('on');
  }
  if (!givenOrder) return;
  closeDialog();
  document.querySelector('.shell').inert = true;
  el('coach').hidden = true;
  battle = create(givenOrder);
  state.phase = 'battle';
  const field = el('field');
  field.hidden = false;
  battleCleanup = mount(field, battle);
  const cards = document.createElement('div');
  cards.id = 'battleHand';
  field.insertBefore(cards, field.querySelector('.bm-battle-log'));
  hand(cards, state, battle);
  field.scrollTop = 0;
  let rivalActed = false;
  const generation = gameGeneration;
  const frame = (time) => {
    if (generation !== gameGeneration || !battle) return;
    const dt = lastFrame ? Math.min(.12, (time - lastFrame) / 1000) : 0;
    lastFrame = time;
    if (!battle.confirming) step(battle, dt);
    if (!rivalActed && !battle.result && battle.elapsed >= 1) {
      rivalActed = true;
      const name = state.enemyCards.find(card => !inspect(state, battle, 'enemy', card).error);
      if (name) play(state, battle, 'enemy', name);
    }
    if (battle.result && !pendingResult) {
      cleanupBattle();
      presentResult(battle.result);
    } else raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  cue('battle');
}
function acknowledgeResult() {
  if (!pendingResult) return;
  const result = pendingResult;
  pendingResult = battle = null;
  closeDialog();
  if (previewMode) {
    previewMode = false;
    state = suspended;
    suspended = null;
    el('menu').classList.remove('off');
    updateMenu();
    return;
  }
  const error = apply(state, result);
  if (error) log(error);
  const end = ending(state);
  state.phase = end ? 'ended' : result.order.side === 'enemy' ? 'ai' : 'map';
  campaignSave(); paint();
  if (end) dialog(el('modal'), 'ending', { outcome: end });
  else if (state.phase === 'ai') runAI(gameGeneration);
  else setCoach(state.coach);
}
function runAI(generation) {
  if (generation !== gameGeneration || !state) return;
  const action = nextAI(state);
  if (action.type === 'done') {
    const error = beginTurn(state);
    if (error) log(error);
    drawCard(state, 'player'); drawCard(state, 'enemy');
    state.phase = ending(state) ? 'ended' : 'map';
    log(`Rival orders complete. ${state.lastBrief}`);
    campaignSave(); paint();
    const end = ending(state);
    if (end) dialog(el('modal'), 'ending', { outcome: end });
    return;
  }
  if (action.type === 'card') {
    const outcome = play(state, null, 'enemy', action.name, action.id);
    if (outcome) log(outcome);
  } else if (action.type === 'recruit') {
    const error = recruit(state, action.id, 'enemy'); log(error || `Rival recruited at ${state.regions.find((r) => r.id === action.id)?.name}.`);
  } else if (action.type === 'move') {
    const error = move(state, action.order); log(error || `Rival marched toward ${state.regions.find((r) => r.id === action.order.to)?.name}.`);
  } else if (action.type === 'attack') {
    const forecastData = forecast(action.order);
    if (action.mode === 'battle') return startBattle('campaign', action.order);
    else { const result = auto(action.order); apply(state, result); log(`Rival attacked ${state.regions.find((r) => r.id === action.order.to)?.name}: ${result.won ? 'captured' : 'repelled'} (${forecastData.text}).`); }
  }
  campaignSave(); paint();

  aiTimer = setTimeout(() => runAI(generation), 380);
}
function endTurn() {
  if (!state || previewMode || state.phase !== 'map') return;
  setCoach(3);
  state.phase = 'ai'; state.aiStep = 0; log('Your orders are in. The rival marshal is moving.');
  campaignSave(); paint(); cue('march');
  const generation = gameGeneration;
  aiTimer = setTimeout(() => runAI(generation), 180);
}
function replayCoach() {
  if (!state || !el('game').classList.contains('on')) startCampaign(Boolean(localStorage.getItem('bannerMarchSave')) && !ending(load()));
  if (state.phase === 'map') setCoach(0);
}

on('select', ({ id }) => {
  if (state?.phase !== 'map') return;
  state.selected = id;
  campaignSave(); paint(); cue('select');
  if (state.coach < 3) setCoach(Math.max(1, state.coach));
});
on('target', ({ from, to }) => {
  const count = state.selected === from ? Number(el('marchCount').value) : Math.max(1, state.regions[from].troops - 1);
  beginOrder(from, to, count);
});
on('intent', ({ action, id, n, to }) => {
  if (action === 'attack' || action === 'move') beginOrder(id, to, n);
  else if (action === 'count' && chooserOrder) chooserOrder.n = n;
  else if ((action === 'auto' || action === 'battle') && chooserOrder) {
    beginOrder(chooserOrder.from, chooserOrder.to, n, action);
  } else if (action === 'recruit') {
    const error = recruit(state, id);
    if (error) log(error);
    campaignSave(); paint(); cue('recruit');
  } else if (action === 'continue') acknowledgeResult();
  else if (action === 'restart') { closeDialog(); startCampaign(); }
  else if (action === 'coach') replayCoach();
  else if (action === 'coachNext' || action === 'coachSkip') setCoach(n);
  else if (action === 'endTurn') endTurn();
  else if (['close', 'closeDialog', 'cancel'].includes(action) && !pendingResult) closeDialog();
});
on('play', () => {
  if (state.phase === 'map') { campaignSave(); paint(); }
  cue('tap');
});
let noticeTimer;
on('reason', ({ text }) => {
  clearTimeout(noticeTimer);
  el('statusLine').textContent = text;
  noticeTimer = setTimeout(() => { el('statusLine').textContent = ''; }, 3500);
});

el('newGame').onclick = () => startCampaign(false);
el('continue').onclick = () => startCampaign(true);
el('tutorial').onclick = replayCoach;
el('showRules').onclick = () => dialog(el('modal'), 'rules');
el('preview').onclick = () => startBattle('preview');
el('mute').onclick = () => { toggleMute(); updateMenu(); cue('tap'); };
el('modal').onclick = event => {
  if (event.target === el('modal') && ['rules', 'chooser', 'notice'].includes(event.target.dataset.kind)) closeDialog();
};
thumbnail(el('sample'), practice);
updateMenu();

window.__GAME__ = Object.freeze({
  getState: () => {
    const current = suspended || state;
    if (!current) return null;
    const econ = economy(current);
    return structuredClone({ ...current, economy: econ, net: econ.net });
  },
  getBattle: () => battle ? structuredClone(battle) : null,
  startBattle: (kind = 'preview') => {
    if (kind === 'preview') startBattle();
    if (kind === 'card' && chooserOrder && el('modal').dataset.kind === 'chooser') {
      beginOrder(chooserOrder.from, chooserOrder.to, chooserOrder.n, 'battle');
    }
  },
  getEndings: () => {
    const outcome = (suspended || state) && ending(suspended || state);
    return { win: outcome === 'win', lose: outcome === 'lose' };
  },
});

export { acknowledgeResult, beginOrder, endTurn, startBattle };
