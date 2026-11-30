import {
  mdiAccount,
  mdiArrowDown,
  mdiContentSave,
  mdiCookie,
  mdiEmail,
  mdiEye,
  mdiEyeOff,
  mdiLock,
  mdiMinus,
  mdiPlus,
  mdiRestore,
  mdiSendCircle,
  mdiStopCircle
} from '@mdi/js';

// Icone dei componenti come percorsi SVG: il prefisso `svg:` fa usare a Vuetify il set SVG,
// sempre presente, cosi' i siti ospiti non devono caricare il font mdi per questo modulo.
const svg = (path) => `svg:${path}`;

export default {
  account: svg(mdiAccount),
  arrowDown: svg(mdiArrowDown),
  contentSave: svg(mdiContentSave),
  cookie: svg(mdiCookie),
  email: svg(mdiEmail),
  eye: svg(mdiEye),
  eyeOff: svg(mdiEyeOff),
  lock: svg(mdiLock),
  minus: svg(mdiMinus),
  plus: svg(mdiPlus),
  restore: svg(mdiRestore),
  sendCircle: svg(mdiSendCircle),
  stopCircle: svg(mdiStopCircle)
};
