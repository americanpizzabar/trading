import { hostEngine } from './host';
import type { EnginePort } from './protocol';

void hostEngine(self as unknown as EnginePort);
