// React Router needs these in the test environment (jsdom does not have them)
import { TextDecoder, TextEncoder } from 'util';

if (!global.TextEncoder) Object.assign(global, { TextDecoder, TextEncoder });
