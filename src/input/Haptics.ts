import { clamp } from '../core/math';
import type { InputSettings } from './bindings';

/** 手把震動。任何不支援或失敗的情況都安靜略過。 */
export class Haptics {
  private busyUntil = 0;
  private strength = 0;

  constructor(
    private readonly settings: InputSettings,
    private readonly getPad: () => Gamepad | null,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get supported(): boolean {
    return typeof this.getPad()?.vibrationActuator?.playEffect === 'function';
  }

  /** strong：低頻大馬達；weak：高頻小馬達 */
  rumble(strong: number, weak: number, ms: number): void {
    if (!this.settings.vibration || !this.supported) return;
    const t = this.now();
    const strength = Math.max(strong, weak);
    // 新的震動會取代舊的，別讓路肩的輕震蓋掉撞擊
    if (t < this.busyUntil && strength <= this.strength) return;
    this.busyUntil = t + ms * 0.8;
    this.strength = strength;
    try {
      this.getPad()!
        .vibrationActuator.playEffect('dual-rumble', {
          duration: ms,
          strongMagnitude: clamp(strong, 0, 1),
          weakMagnitude: clamp(weak, 0, 1),
        })
        ?.catch(() => {});
    } catch {
      /* 有些瀏覽器會同步丟出錯誤 */
    }
  }
}
