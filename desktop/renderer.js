import { CHARACTER_LIST, DEFAULT_APPEARANCE, getCharacter, normalizeAppearance, recallAppearance, createWardrobe, spriteUrl, PLACEHOLDER, createLinePicker, visualOf, sceneText, matchesCharacter } from '../lib/characters.js';
import { createSpriteCache } from './sprite-cache.js';
import { createIdolPicker } from './idol-picker.js';

const api = window.yukimiDesktop;
const settingsOnly = api.mode === 'settings';
const element = id => document.getElementById(id);
const pet = element('pet'), desktop = element('desktop'), notices = element('notices'), noticeList = element('notice-list');
const settings = element('settings'), dialogue = element('dialogue');
const petWrap = element('pet-wrap');
const sprites = createSpriteCache();
const nextLine = createLinePicker();
let preferences = { ...DEFAULT_APPEARANCE };
let looks = {}, appearanceLoading = false;
let { IMG, ICONS, PETITS, CARDS } = getCharacter(preferences.characterId);
let renderedCharacter = null, warmedOutfit = null;
let currentNotices = { persistent: [], transient: null, queuedCount: 0 };
const outfitSteps = [];
let flipSequence = 0, flipPending = 0, flipping = false, lastNoticeSignature = '';
let dialogueTimer, longPressTimer, clickTimer, pointer, regionFrame = 0;
let runningCount = 0, greeted = false;
let talkMinutes, talkTimer;
const NOTICE_KIND_LABEL = { question: '需要你回答', approval: '需要审批', completed: '本轮完成', error: '本轮失败', aborted: '本轮中止' };
let spriteRequest = 0, appearanceRequest = 0, requestedSpriteUrl = '';

function layoutPanels() {
  const rect = petWrap.getBoundingClientRect(), inset = 8, gap = 12;
  const width = Math.max(1, Math.min(320, innerWidth - inset * 2));
  const left = Math.max(inset, Math.min(rect.x + rect.width / 2 - width / 2, innerWidth - width - inset));
  if (settingsOnly) return;
  const above = { start: inset, end: Math.max(inset, rect.y - gap), above: true };
  const below = { start: Math.min(innerHeight - inset, rect.bottom + gap), end: innerHeight - inset, above: false };
  above.height = above.end - above.start; below.height = below.end - below.start;
  const main = above.height >= below.height ? above : below;
  for (const node of [notices, dialogue]) {
    node.style.left = `${left}px`; node.style.width = `${width}px`; node.style.bottom = 'auto';
  }
  notices.style.maxHeight = '270px'; noticeList.style.maxHeight = '220px';
  const bubble = !notices.hidden ? notices : !dialogue.hidden ? dialogue : null;
  if (bubble) {
    bubble.style.maxHeight = `${main.height}px`;
    const height = Math.min(main.height, Math.ceil(bubble.getBoundingClientRect().height));
    bubble.style.top = `${main.above ? main.end - height : main.start}px`;
    if (bubble === notices) noticeList.style.maxHeight = `${Math.max(0, height - element('notice-heading').getBoundingClientRect().height - 14)}px`;
  }
  const running = element('running');
  running.style.right = 'auto';
  running.style.left = `${Math.max(inset - rect.x, Math.min(rect.width - running.offsetWidth + 18, innerWidth - inset - rect.x - running.offsetWidth))}px`;
  requestAnimationFrame(reportRegions);
}

function acceptLayout(value) {
  if (!value || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(value[key]))) return;
  petWrap.style.left = `${value.x}px`; petWrap.style.top = `${value.y}px`; petWrap.style.bottom = 'auto';
  petWrap.style.width = pet.style.width = `${value.width}px`;
  petWrap.style.height = pet.style.height = `${value.height}px`;
  pet.style.setProperty('--idle-lift', `${Math.min(6, Math.max(0, value.y))}px`);
  layoutPanels();
}

function appearanceStatus(loading, message = '') {
  appearanceLoading = loading;
  element('character-status').textContent = message;
  if (!loading) element('character-anim').hidden = true;
  if (!settingsOnly) return;
  for (const slot of presetSlots) slot.save.disabled = slot.clear.disabled = loading;
  for (const tile of element('outfits').children) tile.children[1].disabled = loading;
  if (preview.open) refreshPreview();
}
function setPreferences(patch) {
  if (!Object.hasOwn(patch, 'characterId') && !Object.hasOwn(patch, 'cardIndex') && !Object.hasOwn(patch, 'petitIndex')) {
    api.setPreferences(recallAppearance(patch, preferences, looks));
    return;
  }
  const request = ++appearanceRequest;
  const original = { ...preferences };
  const next = recallAppearance(patch, preferences, looks);
  // A newer outfit/pose request cancels any optimistic character choice, too.
  idolPicker.setSelected(next.characterId);
  const switching = next.characterId !== preferences.characterId;
  appearanceStatus(true, switching ? `正在切到${getCharacter(next.characterId).name}，当前仍为${getCharacter(preferences.characterId).name}` : '加载中…');
  const anim = element('character-anim');
  if (anim) {
    const source = visualOf(next.characterId).anim;
    if (source) { anim.src = source; anim.hidden = false; } else anim.hidden = true;
  }
  const load = sprites.focus?.bind(sprites) ?? sprites.load.bind(sprites);
  load(spriteUrl(next)).then(image => {
    if (request !== appearanceRequest) return;
    // Presets own the background; an outfit-only request inherits the latest one.
    const superseded = preferences.characterId !== original.characterId || preferences.cardIndex !== original.cardIndex
      || preferences.petitIndex !== original.petitIndex || (Object.hasOwn(patch, 'bg') && preferences.bg !== original.bg);
    if (image && !superseded) {
      const selected = recallAppearance(patch, preferences, looks);
      // A fresh settings packet may have changed the destination's saved look mid-load.
      if (spriteUrl(selected) !== spriteUrl(next)) { setPreferences(patch); return; }
      // Keep the old idol's destructive controls locked until the main process commits the switch.
      if (!settingsOnly || !switching) appearanceStatus(false);
      api.setPreferences(selected);
    } else {
      appearanceStatus(false, superseded ? '已被新搭配取消' : '加载失败，已保留当前搭配');
      idolPicker.setSelected(preferences.characterId, true);
    }
  });
}
function refreshPreferences() {
  const character = getCharacter(preferences.characterId);
  ({ IMG, ICONS, PETITS, CARDS } = character);
  pet.alt = character.name + " 纸片小人";
  const stamp = element('character-stamp');
  if (stamp) {
    const source = visualOf(character.id).stamp;
    stamp.hidden = !source;
    if (source) stamp.src = source; else stamp.removeAttribute('src');
  }
  pet.setAttribute?.("aria-label", "与" + character.name + "互动；双击换装，右键打开小屋与桌宠菜单，长按设置");
  if (renderedCharacter !== character.id) { renderedCharacter = character.id; renderChoices(character); idolPicker.setSelected(character.id, true); }
  const url = spriteUrl(preferences);
  if (requestedSpriteUrl !== url) {
    requestedSpriteUrl = url;
    const request = ++spriteRequest;
    // Keep the displayed outfit until its replacement has downloaded and decoded.
    sprites.load(url).then(image => {
      if (request !== spriteRequest) return;
      if (image) { pet.src = image.src; element('fallback').hidden = true; }
      else { requestedSpriteUrl = ''; element('fallback').hidden = Boolean(pet.src); }
    });
  }
  if (settingsOnly) refreshOffice(character);
}
function reportRegions() {
  if (settingsOnly) return;
  const targets = [{ node: pet, sprite: true }, ...[notices, settings].filter(node => !node.hidden).map(node => ({ node }))];
  const rectangles = targets.map(({ node, sprite }) => {
    const rect = node.getBoundingClientRect();
    const transform = sprite ? getComputedStyle(node).transform : 'none';
    const mirrored = transform !== 'none' && new DOMMatrixReadOnly(transform).m11 < 0;
    return { x: Math.max(0, rect.x), y: Math.max(0, rect.y), width: Math.min(rect.width, innerWidth - Math.max(0, rect.x)), height: Math.min(rect.height, innerHeight - Math.max(0, rect.y)), ...(sprite ? { sprite: true, mirrored } : {}) };
  }).filter(rect => rect.width > 0 && rect.height > 0);
  api.setRegions(rectangles);
}
function refreshFlipRegions() {
  regionFrame = 0;
  reportRegions();
  if (flipping) regionFrame = requestAnimationFrame(refreshFlipRegions);
}
function renderNotices() {
  const visible = currentNotices.persistent.length ? currentNotices.persistent : currentNotices.transient ? [currentNotices.transient] : [];
  notices.hidden = visible.length === 0;
  if (visible.length) { dialogue.hidden = true; clearTimeout(dialogueTimer); }
  element('notice-heading').textContent = '会话提醒';
  const signature = JSON.stringify(visible);
  if (signature !== lastNoticeSignature) {
    const oldScroll = noticeList.scrollTop;
    noticeList.replaceChildren();
    for (const notice of visible) {
      const button = document.createElement('button'); button.className = `notice notice-${notice.kind}`;
      const title = document.createElement('span'); title.className = 'notice-title'; title.textContent = notice.title;
      // The host resolves the idol's scene line ((营业名) already carries the session title).
      const text = document.createElement('span'); text.className = 'notice-text'; text.textContent = notice.text || PLACEHOLDER;
      const tip = document.createElement('span'); tip.className = 'notice-tip'; tip.textContent = NOTICE_KIND_LABEL[notice.kind] ?? '';
      button.append(title, text, tip); button.addEventListener('click', () => api.openSession(notice.sessionId));
      noticeList.append(button);
    }
    noticeList.scrollTop = oldScroll;
    lastNoticeSignature = signature;
  }
  requestAnimationFrame(reportRegions);
}
function acceptState(packet) {
  if (!packet || !packet.preferences || !packet.notices) return;
  looks = packet.looks ?? {};
  if (packet.preferences.characterId && packet.preferences.characterId !== preferences.characterId) { appearanceRequest++; flipPending = 0; outfitSteps.length = 0; }
  const next = normalizeAppearance(packet.preferences, preferences);
  if (next.characterId !== preferences.characterId) sprites.focus?.(spriteUrl(next));
  const switched = next.characterId !== preferences.characterId;
  if (settingsOnly && (switched || next.cardIndex !== preferences.cardIndex || next.petitIndex !== preferences.petitIndex || next.bg !== preferences.bg)) {
    if (confirmPreset.open) confirmPreset.close();
    element('preset-status').textContent = '';
    if (switched) {
      if (preview.open) preview.close();
      appearanceStatus(false);
    }
  }
  preferences = next; currentNotices = packet.notices;
  if (Number.isInteger(packet.runningCount)) runningCount = packet.runningCount;
  if (!settingsOnly) scheduleTalk(packet.talkMinutes ?? 10);
  if (switched) syncAccent();
  refreshPreferences(); renderNotices();
  if (!settingsOnly && switched) say(sceneLine('stamina'));
  if (!settingsOnly && !greeted) { greeted = true; say(greetingLine()); }
  const warmKey = preferences.characterId + ':' + preferences.cardIndex;
  if (!settingsOnly && warmedOutfit !== warmKey) {
    warmedOutfit = warmKey;
    const nextOutfit = (preferences.cardIndex + 1) % PETITS.length;
    const urls = [...PETITS[preferences.cardIndex], ...PETITS[nextOutfit]].map(file => IMG + file);
    sprites.retainWarm?.(urls);
    sprites.warm(urls);
  }
  const running = element('running'); running.hidden = runningCount === 0; running.textContent = `运行中 · ${runningCount}`;
  if (!settingsOnly && packet.layout) acceptLayout(packet.layout); else layoutPanels();
  if (Number.isInteger(packet.flipSequence) && packet.flipSequence > flipSequence) {
    flipPending += packet.flipSequence - flipSequence; flipSequence = packet.flipSequence; performFlip();
  }
  if (Array.isArray(packet.newlyShown) && packet.newlyShown.length) requestAnimationFrame(() => api.shown(packet.newlyShown));
}
async function performFlip(step = 0) {
  if (step && outfitSteps.length < 16) outfitSteps.push(step);
  if (flipping || (!outfitSteps.length && flipPending < 1)) return;
  const direction = outfitSteps.shift();
  if (!direction) flipPending--;
  flipping = true;
  const original = { characterId: preferences.characterId, cardIndex: preferences.cardIndex, petitIndex: preferences.petitIndex };
  const patch = direction ? { cardIndex: (original.cardIndex + direction + PETITS.length) % PETITS.length, petitIndex: 0 } : { petitIndex: (original.petitIndex + 1) % PETITS[original.cardIndex].length };
  const request = appearanceRequest;
  const image = await sprites.load(spriteUrl({ ...original, ...patch }));
  if (preferences.characterId !== original.characterId) { flipping = false; performFlip(); return; }
  pet.classList.remove('flipping'); void pet.offsetWidth; pet.classList.add('flipping');
  if (!regionFrame) regionFrame = requestAnimationFrame(refreshFlipRegions);
  setTimeout(() => {
    if (image && request === appearanceRequest && preferences.characterId === original.characterId && preferences.cardIndex === original.cardIndex && preferences.petitIndex === original.petitIndex) setPreferences(patch);
  }, 250);
  setTimeout(() => { flipping = false; pet.classList.remove('flipping'); performFlip(); }, 540);
}
function syncAccent() {
  const style = document.documentElement && document.documentElement.style;
  if (!style) return;
  const visual = visualOf(preferences.characterId);
  const { light, dark } = visual.palette;
  style.setProperty('--yukimi-accent', visual.accent);
  for (const key of Object.keys(light)) {
    style.setProperty(`--idol-${key}`, `light-dark(${light[key]}, ${dark[key]})`);
  }
}
syncAccent();

function say(text) {
  if (!text || !notices.hidden || settingsOnly) return;
  dialogue.textContent = text; dialogue.hidden = false;
  layoutPanels();
  const duration = Math.min(15000, Math.max(3200, 1500 + Array.from(text).length * 180));
  clearTimeout(dialogueTimer); dialogueTimer = setTimeout(() => { dialogue.hidden = true; layoutPanels(); }, duration);
  return true;
}
function sceneLine(key) {
  return sceneText(preferences.characterId, key);
}
function greetingLine() {
  const hour = new Date().getHours();
  return sceneLine(hour < 11 ? 'morning' : hour < 17 ? 'noon' : 'night');
}
function interact() {
  if (settingsOnly) return;
  flipPending++; performFlip();
  if (!notices.hidden) return;
  const speaker = getCharacter(preferences.characterId);
  const outfit = speaker.outfitIds[preferences.cardIndex];
  const text = nextLine(speaker, outfit);
  if (say(text)) api.clickDialogue({ characterId: speaker.id, outfit, scene: 'random', text });
}
function setPanel(open) { idolPicker.close(); api.panel(open); }
let panelDragging = false;
const panelHeader = element('settings-header');
panelHeader.addEventListener('pointerdown', event => {
  if (!settingsOnly || event.button !== 0 || event.target === element('close-settings')) return;
  event.preventDefault(); panelHeader.setPointerCapture(event.pointerId); panelDragging = true;
  api.panelDrag('start', { x: event.screenX, y: event.screenY });
});
function endPanelDrag() { if (panelDragging) { panelDragging = false; api.panelDrag('end'); } }
panelHeader.addEventListener('pointerup', endPanelDrag);
panelHeader.addEventListener('pointercancel', endPanelDrag);
window.addEventListener('blur', endPanelDrag);
element('close-settings').addEventListener('click', () => setPanel(false));
element('toggle-sign').addEventListener('click', () => setPreferences({ showSign: !preferences.showSign }));
element('toggle-mobamas').addEventListener('click', () => setPreferences({ showMobamas: !preferences.showMobamas }));
let favoriteStorage;
try { favoriteStorage = window.localStorage; } catch { /* Storage can be disabled by the runtime. */ }
const idolPicker = createIdolPicker({
  root: element('idol-picker'), input: element('character-search'), list: element('character-options'),
  favorite: element('character-favorite'), empty: element('character-empty'), avatar: settingsOnly ? element('character-avatar') : null,
  characters: CHARACTER_LIST, matches: matchesCharacter, selectedId: preferences.characterId,
  storage: favoriteStorage, onSelect: characterId => setPreferences({ characterId }),
});

const wardrobe = createWardrobe(favoriteStorage);
const favoriteNote = element('favorite-note'), defaultNote = favoriteNote.textContent;
const preview = element('card-preview'), confirmPreset = element('confirm-preset');
const presetSlots = [];
let inventory, onlyFavorites = false, poseOutfit = null, previewIndex = 0, pendingPreset;

function action(text, onClick) {
  const button = document.createElement('button');
  button.textContent = text;
  button.addEventListener('click', onClick);
  return button;
}
function imageChoice(src, label, caption, onClick) {
  const button = action('', onClick);
  button.title = label;
  button.setAttribute('aria-label', label);
  const image = document.createElement('img');
  image.alt = ''; image.loading = 'lazy'; image.fetchPriority = 'low'; image.src = src;
  const text = document.createElement('span'); text.textContent = caption;
  button.append(image, text);
  return button;
}
function pressed(button, value) {
  button.setAttribute('aria-pressed', String(value));
  button.classList.toggle('selected', value);
}
function refreshStorageNote() {
  const temporary = wardrobe.isTemporary(preferences.characterId);
  favoriteNote.classList.toggle('temporary', temporary);
  const message = temporary ? '本地存储不可用，衣装收藏与预设仅本次可用。' : defaultNote;
  if (favoriteNote.textContent !== message) favoriteNote.textContent = message;
}
function selectPart(key, index) {
  if (preferences[key] !== index) { setPreferences({ [key]: index }); return; }
  // Reaffirming the displayed look cancels an in-flight switch without resetting the pose.
  if (appearanceLoading) {
    appearanceRequest++;
    appearanceStatus(false);
    idolPicker.setSelected(preferences.characterId, true);
  }
}
function renderChoices(character) {
  const outfits = element('outfits'), backgrounds = element('backgrounds');
  outfits.replaceChildren(); backgrounds.replaceChildren();
  for (const [index, icon] of ICONS.entries()) {
    const id = character.outfitIds[index];
    const choice = imageChoice(IMG + icon, `衣装 ${id}`, id, () => selectPart('cardIndex', index));
    const tile = document.createElement('div');
    const favorite = action('☆', () => {
      if (appearanceLoading) return;
      inventory = wardrobe.toggle(character.id, id);
      refreshStorageNote();
      refreshFavorites(character);
      if (tile.hidden) element('favorite-filter').focus();
    });
    favorite.className = 'outfit-star';
    tile.append(choice, favorite); outfits.append(tile);
  }
  for (const [index, card] of CARDS.entries()) {
    const choice = imageChoice(card.url, `预览 ${card.label}`, card.label, () => openPreview(index));
    choice.setAttribute('aria-haspopup', 'dialog');
    backgrounds.append(choice);
  }
  if (!settingsOnly) return;
  inventory = wardrobe.get(character.id);
  refreshStorageNote();
  onlyFavorites = false; poseOutfit = null;
  element('outfit-panel').scrollTop = element('gallery-panel').scrollTop = element('preset-panel').scrollTop = 0;
  refreshFavorites(character);
}
function refreshFavorites(character) {
  const { favorites } = inventory;
  const filter = element('favorite-filter');
  filter.textContent = `只看收藏 · ${favorites.length}`;
  pressed(filter, onlyFavorites);
  element('outfit-heading').textContent = `衣装 · ${onlyFavorites ? favorites.length : ICONS.length}`;
  element('outfit-empty').hidden = !onlyFavorites || favorites.length > 0;
  for (const [index, tile] of [...element('outfits').children].entries()) {
    const id = character.outfitIds[index], saved = favorites.includes(id);
    tile.hidden = onlyFavorites && !saved;
    const star = tile.children[1];
    star.textContent = saved ? '★' : '☆';
    star.title = `${saved ? '取消收藏' : '收藏'}衣装 ${id}`;
    star.setAttribute('aria-label', star.title);
    star.setAttribute('aria-pressed', String(saved));
  }
}
function describeLook(look) {
  const id = getCharacter(preferences.characterId).outfitIds[look.cardIndex];
  return `衣装 ${id} · 姿态 ${look.petitIndex + 1} · ${CARDS.find(card => card.url === look.bg).label}`;
}
function refreshOffice(character) {
  const { cardIndex, petitIndex, bg, showSign, showMobamas } = preferences;
  element('toggle-sign').textContent = `签名 ${showSign ? '开' : '关'}`;
  element('toggle-mobamas').textContent = `Mobamas ${showMobamas ? '开' : '关'}`;
  pressed(element('toggle-sign'), showSign); pressed(element('toggle-mobamas'), showMobamas);
  element('current-summary').textContent = `当前 · ${describeLook(preferences)}`;
  if (element('current-image').src !== bg) element('current-image').src = bg;
  element('pose-heading').textContent = `衣装 ${character.outfitIds[cardIndex]} · 姿态 ${petitIndex + 1}`;
  const poses = element('poses');
  if (poseOutfit !== cardIndex) {
    poseOutfit = cardIndex;
    poses.replaceChildren(...PETITS[cardIndex].map((file, index) =>
      imageChoice(IMG + file, `姿态 ${index + 1}`, String(index + 1), () => selectPart('petitIndex', index))));
  }
  for (const [index, button] of [...poses.children].entries()) pressed(button, index === petitIndex);
  for (const [index, tile] of [...element('outfits').children].entries()) pressed(tile.children[0], index === cardIndex);
  for (const [index, button] of [...element('backgrounds').children].entries()) {
    const current = CARDS[index].url === bg;
    button.setAttribute('aria-current', String(current));
    button.classList.toggle('selected', current);
  }
  if (preview.open) refreshPreview();
  refreshPresets();
}

function refreshPreview() {
  const card = CARDS[previewIndex];
  const image = element('preview-image');
  if (image.src !== card.url) image.src = card.url;
  image.alt = card.label;
  element('card-caption').textContent = `${card.label} · ${previewIndex + 1} / ${CARDS.length}`;
  const apply = element('apply-background');
  apply.textContent = card.url === preferences.bg ? '当前背景' : '应用为背景';
  apply.disabled = card.url === preferences.bg || appearanceLoading;
}
function openPreview(index) {
  previewIndex = index;
  refreshPreview();
  preview.showModal();
}
function browse(step) {
  previewIndex = (previewIndex + step + CARDS.length) % CARDS.length;
  refreshPreview();
}

function refreshPresets() {
  for (const [slot, row] of presetSlots.entries()) {
    const preset = inventory.presets[slot];
    row.summary.textContent = preset ? describeLook(preset) : '尚未保存';
    row.image.hidden = row.apply.hidden = row.clear.hidden = !preset;
    row.save.textContent = preset ? '覆盖' : '保存当前';
    row.save.setAttribute('aria-label', `${preset ? '覆盖' : '保存当前搭配到'}预设 ${slot + 1}`);
    if (!preset) { row.image.removeAttribute('src'); continue; }
    if (row.image.src !== preset.bg) row.image.src = preset.bg;
    const active = preset.bg === preferences.bg && preset.cardIndex === preferences.cardIndex && preset.petitIndex === preferences.petitIndex;
    row.apply.textContent = active ? '使用中' : '应用';
    row.apply.disabled = active;
  }
}
function changePreset(slot, clear) {
  inventory = clear ? wardrobe.clear(preferences.characterId, slot) : wardrobe.save(preferences, slot);
  refreshStorageNote();
  refreshPresets();
  element('preset-status').textContent = `预设 ${slot + 1} 已${clear ? '清空' : '保存'}`;
  presetSlots[slot].save.focus();
}
function editPreset(slot, clear) {
  if (appearanceLoading) return;
  if (!inventory.presets[slot]) { changePreset(slot, false); return; }
  const verb = clear ? '清空' : '覆盖';
  element('confirm-title').textContent = `${verb}预设 ${slot + 1}？`;
  element('confirm-detail').textContent = clear ? `将移除「${describeLook(inventory.presets[slot])}」，不影响当前搭配。` : `将用当前搭配「${describeLook(preferences)}」替换原预设。`;
  element('confirm-action').textContent = `确认${verb}`;
  pendingPreset = { slot, clear };
  confirmPreset.showModal();
}
function createPresetSlot(slot) {
  const row = document.createElement('div');
  row.setAttribute('role', 'group'); row.setAttribute('aria-label', `预设 ${slot + 1}`);
  const image = document.createElement('img'); image.alt = ''; image.loading = 'lazy';
  const info = document.createElement('div'), title = document.createElement('strong'), summary = document.createElement('span');
  title.textContent = `预设 ${slot + 1}`; info.append(title, summary);
  const controls = document.createElement('div'); controls.className = 'preset-actions';
  const apply = action('应用', () => setPreferences(inventory.presets[slot]));
  const save = action('保存当前', () => editPreset(slot, false));
  const clear = action('清空', () => editPreset(slot, true));
  controls.append(apply, save, clear); row.append(image, info, controls);
  element('presets').append(row);
  presetSlots.push({ image, summary, apply, save, clear });
}

function initOffice() {
  const tabs = ['tab-outfits', 'tab-gallery', 'tab-presets'].map(element);
  function showTab(active) {
    for (const tab of tabs) {
      tab.tabIndex = tab === active ? 0 : -1;
      tab.setAttribute('aria-selected', String(tab === active));
      element(tab.getAttribute('aria-controls')).hidden = tab !== active;
    }
    active.focus();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => showTab(tab));
    tab.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (!Number.isInteger(target)) return;
      event.preventDefault(); showTab(tabs[(target + tabs.length) % tabs.length]);
    });
  });
  element('favorite-filter').addEventListener('click', () => {
    onlyFavorites = !onlyFavorites; refreshFavorites(getCharacter(preferences.characterId));
  });
  element('show-outfits').addEventListener('click', () => {
    onlyFavorites = false; refreshFavorites(getCharacter(preferences.characterId)); element('favorite-filter').focus();
  });
  element('current-card').addEventListener('click', () => openPreview(CARDS.findIndex(card => card.url === preferences.bg)));
  element('previous-card').addEventListener('click', () => browse(-1));
  element('next-card').addEventListener('click', () => browse(1));
  element('close-preview').addEventListener('click', () => preview.close());
  element('apply-background').addEventListener('click', () => {
    preview.close(); setPreferences({ bg: CARDS[previewIndex].url });
  });
  preview.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); browse(event.key === 'ArrowRight' ? 1 : -1);
  });
  for (let slot = 0; slot < 3; slot++) createPresetSlot(slot);
  element('cancel-action').addEventListener('click', () => confirmPreset.close());
  element('confirm-action').addEventListener('click', () => {
    if (!confirmPreset.open || appearanceLoading) return;
    confirmPreset.close(); changePreset(pendingPreset.slot, pendingPreset.clear);
  });
}
pet.addEventListener('error', () => { element('fallback').hidden = false; });
pet.addEventListener('dragstart', event => event.preventDefault());
pet.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  pet.setPointerCapture(event.pointerId);
  pointer = { x: event.screenX, y: event.screenY, dragging: false, long: false, second: !!clickTimer };
  // Reserve the second press now, before its release can race the single-click timer.
  clearTimeout(clickTimer); clickTimer = null;
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => { if (pointer && !pointer.dragging) { pointer.long = true; setPanel(); } }, 500);
});
pet.addEventListener('pointermove', event => {
  if (!pointer || pointer.long) return;
  if (!pointer.dragging && Math.hypot(event.screenX - pointer.x, event.screenY - pointer.y) > 8) {
    pointer.dragging = true; clearTimeout(longPressTimer); api.drag('start', { x: pointer.x, y: pointer.y });
  }
});
pet.addEventListener('pointerup', () => {
  clearTimeout(longPressTimer);
  if (!pointer) return;
  const previous = pointer; pointer = null;
  if (previous.dragging) { api.drag('end'); return; }
  if (previous.long) return;
  if (previous.second) performFlip(1);
  else clickTimer = setTimeout(() => { clickTimer = null; interact(); }, 280);
});
function cancelPointer() { clearTimeout(longPressTimer); if (pointer?.dragging) api.drag('end'); pointer = null; }
pet.addEventListener('pointercancel', cancelPointer);
window.addEventListener('blur', cancelPointer);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
    // Native modal dialogs handle Escape and restore focus to the opener.
    if (settingsOnly && (preview.open || confirmPreset.open)) return;
    setPanel(false);
  }
  if (event.target === pet && (event.key === 'Enter' || event.key === ' ') && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    if (!event.repeat) interact();
  }
  // Leave ContextMenu and Shift+F10 to Chromium's native context-menu event.
});
if (settingsOnly) {
  document.title = '偶像事务所';
  desktop.classList.add('settings-window'); settings.hidden = false; petWrap.hidden = true;
  initOffice();
}
function scheduleTalk(minutes) {
  if (minutes === talkMinutes || ![0, 5, 10, 30].includes(minutes)) return;
  talkMinutes = minutes;
  clearInterval(talkTimer);
  if (minutes) talkTimer = setInterval(autoTalk, minutes * 60_000);
}
function autoTalk() {
  if (flipping || !notices.hidden || !dialogue.hidden) return;
  const speaker = getCharacter(preferences.characterId);
  const scene = runningCount > 0 ? 'treadmill' : 'stamina';
  const picked = sceneText(speaker.id, scene);
  const outfit = speaker.outfitIds[preferences.cardIndex];
  const useScene = Math.random() < 0.3 && !!picked;
  const text = useScene ? picked : nextLine(speaker, outfit);
  if (say(text)) api.idleDialogue({ characterId: speaker.id, outfit, scene: useScene ? scene : 'random', text });
}
if (!settingsOnly) api.onPetRequest(action => {
  if (action === 'interact') interact();
  else if (action === 'previous') performFlip(-1);
  else if (action === 'next') performFlip(1);
});
if (!settingsOnly) api.onRoom(key => {
  if (['bed', 'aroma', 'doll', 'dresser', 'treadmill', 'stand'].includes(key)) say(sceneLine(key));
});
api.onState(acceptState);
api.onLayout(acceptLayout);
window.addEventListener('resize', layoutPanels);
refreshPreferences(); reportRegions();
const initial = await api.ready(); acceptState(initial);
// The pet's idle movement is at most six pixels; keep the cursor mask aligned.
if (!settingsOnly) setInterval(reportRegions, 80);
