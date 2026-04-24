import { customElement, property } from 'lit/decorators.js';
import { EuphonySession } from '../session/session';
import type { SessionSourceId } from '../../adapters/session';

import '../session/session';

/**
 * Back-compat shim. `<euphony-codex>` is preserved as a public custom
 * element for existing embedders; internally it's just an
 * <euphony-session source="codex">.
 */
@customElement('euphony-codex')
export class EuphonyCodex extends EuphonySession {
  @property({ type: String, attribute: 'source' })
  source: SessionSourceId = 'codex';
}

declare global {
  interface HTMLElementTagNameMap {
    'euphony-codex': EuphonyCodex;
  }
}
