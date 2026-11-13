import { contextBridge, ipcRenderer, webUtils } from 'electron';

const call = (ch: string) => (...a: unknown[]) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('api', {
  state: call('state:get'),
  info: call('info'),
  validateNick: call('nick:validate'),
  login: call('login'),
  logout: call('logout'),
  play: call('play'),
  cancel: call('cancel'),
  repair: call('repair'),
  check: call('check'),
  setRam: call('ram:set'),
  open: call('open'),
  changeRoot: call('root:change'),
  win: call('win'),
  admin: {
    setToken: call('admin:setToken'),
    clearToken: call('admin:clearToken'),
    load: call('admin:load'),
    pick: call('admin:pick'),
    preview: call('admin:preview'),
    publish: call('admin:publish'),
  },
  pathForFile: (f: File) => webUtils.getPathForFile(f),
  onState:(fn: (s: unknown) => void) => { ipcRenderer.on('state', (_e, s) => fn(s)); },
});
