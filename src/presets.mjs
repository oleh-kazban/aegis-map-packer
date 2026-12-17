/**
 * Official DayZ map presets.
 * Paths are relative to the DayZ client install root.
 */
export const OFFICIAL_PRESETS = {
  chernarusplus: {
    id: 'chernarusplus',
    displayName: 'Chernarus+',
    worldNames: ['chernarusplus', 'chernarusplusgloom'],
    worldSizeMeters: 15360,
    worldPbos: ['Addons/worlds_chernarusplus.pbo'],
    dataPbo: 'Addons/worlds_chernarusplus_data.pbo',
  },
  enoch: {
    id: 'enoch',
    displayName: 'Livonia',
    worldNames: ['enoch'],
    worldSizeMeters: 12800,
    worldPbos: ['Addons/worlds_enoch.pbo'],
    dataPbo: 'Addons/worlds_enoch_data.pbo',
  },
  sakhal: {
    id: 'sakhal',
    displayName: 'Sakhal',
    worldNames: ['sakhal'],
    worldSizeMeters: 15360,
    worldPbos: ['sakhal/Addons/worlds_sakhal_ce.pbo', 'sakhal/Addons/worlds_sakhal_data.pbo'],
    dataPbo: 'sakhal/Addons/worlds_sakhal_data.pbo',
  },
};

export function resolvePreset(id) {
  const key = id.toLowerCase();
  if (key === 'chernarus' || key === 'chernarusplus') return OFFICIAL_PRESETS.chernarusplus;
  if (key === 'livonia' || key === 'enoch') return OFFICIAL_PRESETS.enoch;
  if (key === 'sakhal') return OFFICIAL_PRESETS.sakhal;
  return null;
}
