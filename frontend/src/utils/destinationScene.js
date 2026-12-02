/**
 * Picks an illustrated scene and palette for a destination.
 *
 * Trip surfaces use generated artwork instead of remote photos: it costs no
 * network request, works offline (PWA), never leaks a destination to a third
 * party and has no licensing questions. The choice is deterministic so a trip
 * always looks the same everywhere it appears.
 */

const SCENES = [
  ['coast', /beach|coast|goa|island|bay|sea|ocean|gokarna|varkala|kerala|andaman|maldives|bali|phuket|pondicherry|puducherry|alibaug|konkan|lagoon|port|harbou?r|riviera|shore/i],
  ['mountain', /mountain|hill|himalaya|manali|leh|ladakh|shimla|spiti|kasol|mussoorie|darjeeling|ooty|munnar|coorg|alps|peak|valley|trek|sikkim|nainital|kodaikanal|mahabaleshwar|lonavala|matheran|everest|swiss|switzerland/i],
  ['desert', /desert|rajasthan|jaisalmer|jodhpur|bikaner|dubai|sahara|dune|thar|kutch|rann|pushkar|arizona|nevada/i],
  ['forest', /forest|national park|jungle|safari|wildlife|tiger|lake|falls|waterfall|wayanad|jim corbett|ranthambore|kabini|tadoba|meghalaya|cherrapunji/i],
  ['city', /city|mumbai|delhi|bangalore|bengaluru|pune|hyderabad|chennai|kolkata|london|paris|tokyo|new york|singapore|berlin|rome|amsterdam|town|metro|downtown/i],
];

const PALETTES = {
  coast: [['#f7d9b8', '#f2a27a', '#2b7a8c', '#1f5d70', '#e9cf9f', '#fff4dc'], ['#cfe6ef', '#8fc3d6', '#2a6f8f', '#174d66', '#ead7ae', '#fff9ec']],
  mountain: [['#dfe9f2', '#b9cde0', '#6d87a3', '#41586f', '#2b3c4d', '#ffffff'], ['#f3dcc8', '#d7a98b', '#8a6e7d', '#5b4a5c', '#3a3140', '#fff3e8']],
  desert: [['#fbe3c2', '#f0b47c', '#d98b4e', '#b86834', '#8c4a22', '#fff1db'], ['#f6d6c8', '#e7a184', '#c97752', '#a35a39', '#7a3f26', '#fff0e6']],
  forest: [['#e2efe3', '#b7d6bd', '#5d9a73', '#2f6b4c', '#1d4a34', '#f6fbf3'], ['#e7eedb', '#c3d7a8', '#6f9a5b', '#3f6c3e', '#264a2b', '#fbfdf2']],
  city: [['#e6e4f1', '#c3c0dc', '#7b7aa6', '#4f507c', '#2f3152', '#fff7e0'], ['#f4dfd2', '#e0b3a0', '#9b7f8e', '#665a72', '#3d3a52', '#fff2e2']],
  road: [['#f1e6d2', '#d8c3a0', '#8aa58a', '#5e7d65', '#3d5747', '#fff7e6'], ['#e3ecef', '#bfd3d9', '#7f9fa6', '#557880', '#334f57', '#ffffff']],
};

export function hashText(text = '') {
  let hash = 2166136261;
  for (const char of String(text)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function destinationScene(destination = '', title = '') {
  const label = `${destination} ${title}`;
  const kind = SCENES.find(([, pattern]) => pattern.test(label))?.[0] ?? 'road';
  const seed = hashText(label.trim().toLowerCase() || 'convoysync');
  const options = PALETTES[kind];
  return { kind, seed, palette: options[seed % options.length] };
}
