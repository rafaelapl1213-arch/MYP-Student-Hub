/**
 * 2.2.1 companion accessories. Each one is unlocked by an achievement (study-hour milestones 50/100/250/500/1000 h,
 * effort and honour awards). Unlocks come from the stored unlock history, so an accessory stays available even if the
 * achievement is later withdrawn after a correction — appearances, once unlocked, are never taken away.
 */
export const ACCESSORIES = [
  { id: 'scarf', name: 'Scholar scarf', by: 'dedicated_scholar', hint: '50 study hours' },
  { id: 'star_pin', name: 'Century star', by: 'century_club', hint: '100 study hours' },
  { id: 'comet', name: 'Comet aura', by: 'study_master', hint: '250 study hours' },
  { id: 'constellation', name: 'Constellation cloak', by: 'relentless', hint: '500 study hours' },
  { id: 'halo', name: 'Legendary halo', by: 'thousand_hour_club', hint: '1000 study hours' },
  { id: 'ribbon', name: 'Effort ribbon', by: 'effort_bronze', hint: 'Bronze Effort award' },
  { id: 'laurel', name: 'Honor laurel', by: 'honor_roll', hint: 'Honor Roll' },
  { id: 'cap', name: 'Mortarboard', by: 'semester_complete', hint: 'Semester Complete' },
  { id: 'crown', name: 'Perfect crown', by: 'perfect_report', hint: 'Perfect Report' },
] as const;
export type AccessoryId = (typeof ACCESSORIES)[number]['id'];
export const isAccessory = (v: unknown): v is AccessoryId => ACCESSORIES.some((a) => a.id === v);

/** Accessories unlocked by any achievement that was ever unlocked (withdrawn ones included). */
export function unlockedAccessories(everUnlockedKeys: Iterable<string>): Set<AccessoryId> {
  const keys = new Set(everUnlockedKeys);
  return new Set(ACCESSORIES.filter((a) => keys.has(a.by)).map((a) => a.id));
}

/** Study-hour milestones that get a bigger celebration (each one more rewarding than the last). */
export const HOUR_MILESTONES = [10, 20, 30, 40, 50, 60, 75, 90, 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600, 700, 800, 900, 1000] as const;
export function milestoneTier(hours: number) {
  return HOUR_MILESTONES.filter((h) => hours >= h).length;
}

/** Encouraging lines; never guilt or pressure. Picked by situation. */
export function encouragement(o: { name: string; weekMinutes: number; toNextHours: number | null; nextName: string | null; lastSessionMinutes: number | null; seed: number }): string {
  const pick = <T,>(a: T[]) => a[Math.abs(o.seed) % a.length];
  if (o.lastSessionMinutes && o.lastSessionMinutes > 0) return pick([`Great session — ${Math.round(o.lastSessionMinutes)} minutes of focus!`, `${o.name} felt that! ${Math.round(o.lastSessionMinutes)} focused minutes.`, 'That was a solid session. Proud of you!']);
  if (o.toNextHours !== null && o.toNextHours <= 1 && o.nextName) return `Almost there — ${Math.max(1, Math.ceil(o.toNextHours * 60))} minutes to ${o.nextName}!`;
  if (o.weekMinutes >= 300) return pick(['What a week of studying!', 'You’ve been on a roll this week.', 'Your consistency is paying off.']);
  return pick(['Hi! Ready when you are.', 'Every little session counts.', 'Small steps add up. ✨', 'Let’s learn something cool today.', 'Take a break when you need one — I’ll be here.']);
}

/**
 * Auras: equippable effects unlocked by reaching forms (Atlas: study hours; Nova: official results). Shared between
 * both companions. Each is drawn crisply (no fog) and stays behind the creature.
 */
export const AURAS = [
  { id: 'sparks', name: 'Ember sparks', companion: 'atlas', stage: 4, hint: 'Atlas · Gold (30 h)' },
  { id: 'wisps', name: 'Emerald wisps', companion: 'atlas', stage: 6, hint: 'Atlas · Emerald (50 h)' },
  { id: 'shards', name: 'Diamond shards', companion: 'atlas', stage: 10, hint: 'Atlas · Diamond (100 h)' },
  { id: 'runes', name: 'Mythic runes', companion: 'atlas', stage: 12, hint: 'Atlas · Mythic (150 h)' },
  { id: 'constellation', name: 'Constellation', companion: 'atlas', stage: 13, hint: 'Atlas · Astral (175 h)' },
  { id: 'nebula', name: 'Nebula swirl', companion: 'atlas', stage: 16, hint: 'Atlas · Nebula (250 h)' },
  { id: 'ring', name: 'Galactic ring', companion: 'atlas', stage: 17, hint: 'Atlas · Galactic (300 h)' },
  { id: 'planets', name: 'Orbiting planets', companion: 'atlas', stage: 18, hint: 'Atlas · Galactic Ascendant (350 h)' },
  { id: 'lightning', name: 'Cosmic lightning', companion: 'atlas', stage: 19, hint: 'Atlas · Cosmic (400 h)' },
  { id: 'blackhole', name: 'Event horizon', companion: 'atlas', stage: 20, hint: 'Atlas · Cosmic Ascendant (450 h)' },
  { id: 'prismatic', name: 'Prismatic halo', companion: 'atlas', stage: 21, hint: 'Atlas · Universal (500 h)' },
  { id: 'divine', name: 'Divine rays', companion: 'atlas', stage: 22, hint: 'Atlas · Divine (600 h)' },
  { id: 'flames', name: 'Celestial flames', companion: 'atlas', stage: 23, hint: 'Atlas · Eternal (700 h)' },
  { id: 'infinity', name: 'Infinity loop', companion: 'atlas', stage: 25, hint: 'Atlas · Infinity (900 h)' },
  { id: 'absolute', name: 'Absolute ascension', companion: 'atlas', stage: 26, hint: 'Atlas · Absolute Ascension (1,000 h)' },
  { id: 'dawn', name: 'Dawn glow', companion: 'nova', stage: 2, hint: 'Nova · Solaryx (3.0)' },
  { id: 'feathers', name: 'Star feathers', companion: 'nova', stage: 5, hint: 'Nova · Celestara (4.5)' },
  { id: 'crystals', name: 'Floating crystals', companion: 'nova', stage: 6, hint: 'Nova · Crystallion (5.0)' },
  { id: 'honor', name: 'Honor laurel ring', companion: 'nova', stage: 8, hint: 'Nova · Andromedrix (6.0)' },
  { id: 'galaxy', name: 'Spiral galaxy', companion: 'nova', stage: 10, hint: 'Nova · Galactic Sovereign (6.5)' },
  { id: 'ascendant', name: 'Ascendant crown of stars', companion: 'nova', stage: 11, hint: 'Nova · Celestial Ascendant (6.75)' },
] as const;
export type AuraId = (typeof AURAS)[number]['id'];
export const isAura = (v: unknown): v is AuraId => AURAS.some((a) => a.id === v);
/** Auras unlocked by the highest forms ever reached (never taken away). */
export function unlockedAuras(atlasBest: number, novaBest: number): Set<AuraId> {
  return new Set(AURAS.filter((a) => (a.companion === 'atlas' ? atlasBest : novaBest) >= a.stage).map((a) => a.id));
}
