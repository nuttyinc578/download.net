import {validateManifest} from '../shared/manifest.mjs';

function version(value) {
  if (!/^v?\d+(?:\.\d+){0,3}$/i.test(value)) return null;
  return value.replace(/^v/i,'').split('.').map(BigInt);
}

// Never infer a release order from arbitrary version labels, betas or changed hashes.
export function isUpgrade(previous, candidate) {
  if (!previous || previous.id !== candidate.id || previous.publisher !== candidate.publisher ||
      previous.sha256 === candidate.sha256) return false;
  const source = url => new URL(url).pathname.split('/').slice(1,3).join('/').toLowerCase();
  if (source(previous.url) !== source(candidate.url)) return false;
  const a = version(previous.version), b = version(candidate.version);
  if (!a || !b) return false;
  for (let i=0; i<4; i++) {
    const left = a[i] ?? 0n, right = b[i] ?? 0n;
    if (right !== left) return right > left;
  }
  return false;
}

export class VfdnUpdates {
  constructor({enabled, busy, catalog, installed, install, status, schedule=setInterval, cancel=clearInterval}) {
    Object.assign(this,{enabled,busy,catalog,installed,install,status,schedule,cancel});
  }
  start() {
    if (this.timer) return;
    this.timer = this.schedule(()=>this.check(), 6*60*60*1000);
    this.timer.unref?.();
    return this.check();
  }
  stop() {
    this.stopped = true;
    if (this.timer) this.cancel(this.timer);
    this.timer = null;
  }
  async check() {
    if (this.running || this.stopped || !this.enabled() || this.busy() || !this.installed().length) return;
    this.running = true;
    try {
      const {apps} = await this.catalog();
      let count = 0, failures = 0;
      for (const item of apps) {
        if (this.stopped || !this.enabled() || this.busy()) return;
        const previous = this.installed().find(p => p.id === item.id);
        if (!previous) continue;
        try {
          const next = validateManifest(item);
          if (!isUpgrade(previous,next)) continue;
          this.status('Updating ' + next.name + ' to ' + next.version + '…');
          await this.install(next);
          count++;
        } catch { failures++; }
      }
      this.status('VFDN · ' + count + ' updated · ' + failures + ' failed · ' + new Date().toLocaleString());
    } catch {
      this.status('VFDN could not check the catalog. Retrying on the next check.');
    } finally { this.running = false; }
  }
}
