const ADJECTIVES = [
  "Amber", "Bold", "Brisk", "Bright", "Calm", "Clever", "Cosmic", "Daring", "Dusky", "Eager",
  "Fuzzy", "Gentle", "Golden", "Hidden", "Ivory", "Jolly", "Jubilant", "Keen", "Lively", "Lucky",
  "Mellow", "Misty", "Nimble", "Noble", "Olive", "Plucky", "Proud", "Quiet", "Rapid", "Rosy",
  "Silver", "Sleepy", "Sunny", "Swift", "Tender", "Tidy", "Velvet", "Vivid", "Wild", "Witty",
];

const NOUNS = [
  "badger", "cedar", "clover", "comet", "dune", "ember", "falcon", "fern", "glacier", "harbor",
  "heron", "juniper", "kestrel", "lagoon", "lantern", "maple", "marble", "meadow", "nectar", "orchid",
  "otter", "pebble", "quill", "river", "sparrow", "thistle", "tulip", "walrus", "willow", "yarrow",
];

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)]!;
}

export function randomName(taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  for (let i = 0; i < 40; i++) {
    const name = `${pick(ADJECTIVES)} ${pick(NOUNS)}`;
    if (!used.has(name.toLowerCase())) return name;
  }
  return `${pick(ADJECTIVES)} ${pick(NOUNS)} ${Date.now().toString(36).slice(-3)}`;
}
