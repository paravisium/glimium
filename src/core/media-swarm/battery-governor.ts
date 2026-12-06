export interface PowerBudget {
  seeding: boolean;
  hdAllowed: boolean;
  maxPeers: number;
  battery: number | null;
  saveData: boolean;
}

const listeners = new Set<(b: PowerBudget) => void>();
let last: PowerBudget = {
  seeding: true,
  hdAllowed: true,
  maxPeers: 3,
  battery: null,
  saveData: false,
};

function emit() {
  for (const fn of listeners) fn(last);
}

export function getPowerBudget(): PowerBudget {
  return last;
}

export function onPowerBudget(fn: (b: PowerBudget) => void): () => void {
  listeners.add(fn);
  fn(last);
  return () => listeners.delete(fn);
}

function recompute(battery: number | null, charging: boolean) {
  const saveData = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
  const low = battery !== null && battery < 0.2 && !charging;
  last = {
    seeding: !low && !saveData,
    hdAllowed: !low && !saveData,
    maxPeers: low ? 1 : 3,
    battery: battery === null ? null : Math.round(battery * 100),
    saveData,
  };
  emit();
}

export async function startBatteryGovernor(): Promise<void> {
  recompute(null, true);
  if (!('getBattery' in navigator)) return;
  try {
    const bat = await (
      navigator as Navigator & { getBattery: () => Promise<{ level: number; charging: boolean; addEventListener: (e: string, fn: () => void) => void }> }
    ).getBattery();
    const tick = () => recompute(bat.level, bat.charging);
    tick();
    bat.addEventListener('levelchange', tick);
    bat.addEventListener('chargingchange', tick);
  } catch {
    /* API batterie absente */
  }
}
