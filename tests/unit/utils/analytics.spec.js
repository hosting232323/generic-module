import { describe, expect, it, vi, beforeEach } from 'vitest';

import { createAnalytics, createAnalyticsPlugin } from '@/utils/analytics.js';

const trackingResponse = (measurementId) => ({
  json: async () => ({ status: 'ok', data: { measurement_id: measurementId } })
});

beforeEach(() => {
  delete window.gtag;
  delete window.dataLayer;
  document.querySelectorAll('script[src*="googletagmanager.com"]').forEach(script => script.remove());
});

describe('resolveTrackingId', () => {
  it('chiede il measurement id a generic-be e lo espone via getTrackingId', async () => {
    global.fetch = vi.fn(async (url) => {
      expect(String(url)).toBe('https://api.example/analytics/tracking?project=sito.it');
      return trackingResponse('G-ABC123');
    });

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.resolveTrackingId();

    expect(instance.getTrackingId()).toBe('G-ABC123');
  });

  it('senza genericHostname non chiama la rete e resta senza id', async () => {
    global.fetch = vi.fn();

    const instance = createAnalytics({ projectName: 'sito.it' });
    const id = await instance.resolveTrackingId();

    expect(fetch).not.toHaveBeenCalled();
    expect(id).toBeNull();
  });

  it('un fetch che va in errore lascia il tracking id invariato', async () => {
    global.fetch = vi.fn(() => Promise.reject(new Error('rete giu\'')));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    const id = await instance.resolveTrackingId();

    expect(id).toBeNull();
  });

  it('un backend lento non lascia la promise pendente oltre il timeout configurato', async () => {
    global.fetch = vi.fn((url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));

    const instance = createAnalytics({
      genericHostname: 'https://api.example',
      projectName: 'sito.it',
      requestTimeout: 10
    });
    const id = await instance.resolveTrackingId();

    expect(id).toBeNull();
  });

  it('aggiunge lo slash finale all\'hostname quando manca', async () => {
    global.fetch = vi.fn(async (url) => {
      expect(String(url)).toContain('https://api.example/analytics/tracking');
      return trackingResponse('G-ABC123');
    });

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.resolveTrackingId();
  });
});

describe('projectName di default', () => {
  it('deriva il progetto dall\'hostname corrente, togliendo www. e test.', async () => {
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      value: { hostname: 'test.www.sito.it' },
      configurable: true
    });

    global.fetch = vi.fn(async (url) => {
      expect(String(url)).toContain('project=sito.it');
      return trackingResponse('G-ABC123');
    });

    try {
      const instance = createAnalytics({ genericHostname: 'https://api.example' });
      await instance.resolveTrackingId();

      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { value: originalLocation, configurable: true });
    }
  });
});

describe('isAnalyticsEnabled', () => {
  it('e\' falso finche\' il tracking id non e\' stato risolto', () => {
    const instance = createAnalytics({ projectName: 'sito.it' });
    expect(instance.isAnalyticsEnabled()).toBe(false);
  });

  it('e\' vero con un measurement id valido e disabled non impostato', async () => {
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.resolveTrackingId();

    expect(instance.isAnalyticsEnabled()).toBe(true);
  });

  it('resta falso quando disabled e\' esplicito, anche con un id valido', async () => {
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({
      genericHostname: 'https://api.example',
      projectName: 'sito.it',
      disabled: true
    });
    await instance.resolveTrackingId();

    expect(instance.isAnalyticsEnabled()).toBe(false);
  });

  it('rifiuta un id che non comincia per G-', async () => {
    global.fetch = vi.fn(async () => trackingResponse('UA-12345'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.resolveTrackingId();

    expect(instance.isAnalyticsEnabled()).toBe(false);
  });
});

describe('initializeGoogleAnalytics / afterInitialization', () => {
  it('afterInitialization aspetta la risoluzione prima di eseguire il callback', async () => {
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    instance.initializeGoogleAnalytics();

    const callback = vi.fn();
    await instance.afterInitialization(callback);

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('senza init precedente, il callback parte comunque', async () => {
    const instance = createAnalytics({ projectName: 'sito.it' });
    const callback = vi.fn(() => 'valore');

    const result = await instance.afterInitialization(callback);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(result).toBe('valore');
  });

  it('carica lo script gtag solo quando il tracciamento e\' abilitato', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.initializeGoogleAnalytics();
    await vi.advanceTimersByTimeAsync(2000);

    expect(document.querySelector('script[src*="googletagmanager.com"]')).not.toBeNull();

    vi.useRealTimers();
  });

  it('accoda i comandi subito ma scarica lo script solo dopo il load della pagina', async () => {
    vi.useFakeTimers();
    const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.initializeGoogleAnalytics();
    await vi.advanceTimersByTimeAsync(5000);

    // gtag esiste e il default del consenso e' gia' in coda, ma lo script non e' ancora in pagina
    expect(typeof window.gtag).toBe('function');
    expect(Array.from(window.dataLayer[0]).slice(0, 2)).toEqual(['consent', 'default']);
    expect(document.querySelector('script[src*="googletagmanager.com"]')).toBeNull();

    readyState.mockRestore();
    window.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(2000);

    expect(document.querySelectorAll('script[src*="googletagmanager.com"]')).toHaveLength(1);

    vi.useRealTimers();
  });

  it('non tocca il DOM quando il tracciamento resta disabilitato', async () => {
    global.fetch = vi.fn();

    const instance = createAnalytics({ projectName: 'sito.it' });
    await instance.initializeGoogleAnalytics();

    expect(document.querySelector('script[src*="googletagmanager.com"]')).toBeNull();
  });

  it('non duplica lo script se e\' gia\' presente in pagina', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.initializeGoogleAnalytics();
    await instance.initializeGoogleAnalytics();
    await vi.advanceTimersByTimeAsync(2000);

    expect(document.querySelectorAll('script[src*="googletagmanager.com"]')).toHaveLength(1);

    vi.useRealTimers();
  });

  it('imposta il default del consenso prima di ogni altro comando, anche prima del config ritardato', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    const init = instance.initializeGoogleAnalytics();

    // gtag esiste appena finito il load: un page_view del router qui non deve precedere il default.
    await vi.advanceTimersByTimeAsync(0);
    instance.analytics.trackPageView('/', 'Home');
    instance.updateConsent({ analytics_storage: 'granted' });

    await vi.advanceTimersByTimeAsync(1000);
    await init;

    const calls = window.dataLayer.map(args => Array.from(args));
    expect(calls[0].slice(0, 2)).toEqual(['consent', 'default']);
    expect(calls.filter(call => call[0] === 'consent' && call[1] === 'default')).toHaveLength(1);
    const first = (command) => calls.findIndex(call => call[0] === command);
    expect(first('consent')).toBeLessThan(first('js'));
    expect(first('config')).toBeGreaterThan(first('consent'));

    vi.useRealTimers();
  });

  it('configura consent mode e gtag config una volta che lo script e\' pronto', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    const init = instance.initializeGoogleAnalytics();

    await vi.advanceTimersByTimeAsync(1000);
    await init;

    // window.gtag e' lo stub creato da loadGoogleAnalytics, che accoda ogni chiamata in dataLayer:
    // e' l'unico modo per osservare cosa initConsentMode/configureGoogleAnalytics gli hanno passato.
    const calls = window.dataLayer.map(args => Array.from(args));
    expect(calls).toContainEqual(['consent', 'default', expect.objectContaining({ analytics_storage: 'denied' })]);
    expect(calls).toContainEqual(['config', 'G-ABC123', expect.objectContaining({ anonymize_ip: true })]);

    vi.useRealTimers();
  });
});

describe('updateConsent', () => {
  it('aggiorna il consenso quando gtag e\' gia\' disponibile', () => {
    window.gtag = vi.fn();

    const instance = createAnalytics({ projectName: 'sito.it' });
    instance.updateConsent({ analytics_storage: 'granted' });

    expect(window.gtag).toHaveBeenCalledWith('consent', 'update', { analytics_storage: 'granted' });
  });

  it('riprova finche\' gtag non compare', async () => {
    vi.useFakeTimers();
    const instance = createAnalytics({ projectName: 'sito.it' });

    instance.updateConsent({ analytics_storage: 'granted' });
    expect(window.gtag).toBeUndefined();

    window.gtag = vi.fn();
    await vi.advanceTimersByTimeAsync(150);

    expect(window.gtag).toHaveBeenCalledWith('consent', 'update', { analytics_storage: 'granted' });
    vi.useRealTimers();
  });
});

describe('analytics.trackPageView/trackEvent/trackPurchase', () => {
  it('non chiama gtag quando il tracciamento e\' disabilitato', () => {
    window.gtag = vi.fn();
    const instance = createAnalytics({ projectName: 'sito.it' });

    instance.analytics.trackPageView('/home', 'Home');
    instance.analytics.trackEvent('click');
    instance.analytics.trackPurchase('t1', [], 10);

    expect(window.gtag).not.toHaveBeenCalled();
  });

  it('traccia pageview, evento e acquisto quando abilitato', async () => {
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));
    window.gtag = vi.fn();

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.resolveTrackingId();

    instance.analytics.trackPageView('/home', 'Home');
    expect(window.gtag).toHaveBeenCalledWith('config', 'G-ABC123', { page_path: '/home', page_title: 'Home' });

    instance.analytics.trackEvent('signup', { label: 'newsletter' });
    expect(window.gtag).toHaveBeenCalledWith('event', 'signup', expect.objectContaining({
      event_category: 'engagement',
      event_label: 'newsletter'
    }));

    instance.analytics.trackPurchase('t1', [{ id: 'p1' }], 42);
    expect(window.gtag).toHaveBeenCalledWith('event', 'purchase', {
      transaction_id: 't1',
      value: 42,
      currency: 'EUR',
      items: [{ id: 'p1' }]
    });
  });

  it('usa la valuta configurata come default per trackPurchase', async () => {
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));
    window.gtag = vi.fn();

    const instance = createAnalytics({
      genericHostname: 'https://api.example',
      projectName: 'sito.it',
      ecommerceCurrency: 'USD'
    });
    await instance.resolveTrackingId();

    instance.analytics.trackPurchase('t1', [], 42);
    expect(window.gtag).toHaveBeenCalledWith('event', 'purchase', expect.objectContaining({ currency: 'USD' }));
  });

  it('setUserProperty e setAnalyticsEnabled parlano con gtag secondo le regole attese', async () => {
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));
    window.gtag = vi.fn();

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.resolveTrackingId();

    instance.analytics.setUserProperty('plan', 'pro');
    expect(window.gtag).toHaveBeenCalledWith('set', { plan: 'pro' });

    instance.analytics.setAnalyticsEnabled(false);
    expect(window.gtag).toHaveBeenCalledWith('consent', 'update', { analytics_storage: 'denied' });
  });

  it('getTrackingId e isEnabled rispecchiano lo stato dell\'istanza', async () => {
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    await instance.resolveTrackingId();

    expect(instance.analytics.getTrackingId()).toBe('G-ABC123');
    expect(instance.analytics.isEnabled()).toBe(true);
  });
});

describe('createAnalyticsPlugin', () => {
  it('inizializza il tracciamento ed espone $analytics/provide sull\'app', () => {
    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    const plugin = createAnalyticsPlugin(instance);

    const app = { config: { globalProperties: {} }, provide: vi.fn() };
    plugin(app);

    expect(app.config.globalProperties.$analytics).toBe(instance.analytics);
    expect(app.provide).toHaveBeenCalledWith('analytics', instance.analytics);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('in SSR (senza window) non inizializza nulla e non espone $analytics', () => {
    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    const plugin = createAnalyticsPlugin(instance);
    const app = { config: { globalProperties: {} }, provide: vi.fn() };

    try {
      vi.stubGlobal('window', undefined);
      plugin(app);
      expect(app.provide).not.toHaveBeenCalled();
      expect(app.config.globalProperties.$analytics).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('resolveTrackingId - casi limite', () => {
  it('non raddoppia lo slash quando l\'hostname finisce gia\' con /', async () => {
    global.fetch = vi.fn(async (url) => {
      expect(String(url)).toBe('https://api.example/analytics/tracking?project=sito.it');
      return trackingResponse('G-ABC123');
    });

    const instance = createAnalytics({ genericHostname: 'https://api.example/', projectName: 'sito.it' });
    await instance.resolveTrackingId();

    expect(instance.getTrackingId()).toBe('G-ABC123');
  });

  it('una risposta ok ma senza measurement_id lascia il tracking id a null', async () => {
    global.fetch = vi.fn(async () => ({ json: async () => ({ status: 'ok', data: {} }) }));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });

    expect(await instance.resolveTrackingId()).toBeNull();
  });

  it('senza window il progetto di default e\' vuoto', async () => {
    global.fetch = vi.fn(async (url) => {
      expect(String(url)).toMatch(/[?&]project=$/);
      return trackingResponse('G-ABC123');
    });

    try {
      vi.stubGlobal('window', undefined);
      const instance = createAnalytics({ genericHostname: 'https://api.example' });
      await instance.resolveTrackingId();

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(instance.getTrackingId()).toBe('G-ABC123');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('configureGA quando lo script gtag e\' gia\' in pagina', () => {
  it('non reinietta lo script e ritenta finche\' gtag non e\' pronto', async () => {
    vi.useFakeTimers();
    const existing = document.createElement('script');
    existing.src = 'https://www.googletagmanager.com/gtag/js?id=G-PREESISTENTE';
    document.head.appendChild(existing);

    global.fetch = vi.fn(async () => trackingResponse('G-ABC123'));

    const instance = createAnalytics({ genericHostname: 'https://api.example', projectName: 'sito.it' });
    const init = instance.initializeGoogleAnalytics();

    await vi.advanceTimersByTimeAsync(1000);
    await init;

    // loadGoogleAnalytics ha trovato lo script gia' presente ed e' uscito senza
    // creare window.gtag: configureGA e' finita nel ramo di retry.
    expect(window.gtag).toBeUndefined();
    expect(document.querySelectorAll('script[src*="googletagmanager.com"]')).toHaveLength(1);

    window.gtag = function () {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push(arguments);
    };
    await vi.advanceTimersByTimeAsync(100);

    const calls = window.dataLayer.map(args => Array.from(args));
    expect(calls).toContainEqual(['consent', 'default', expect.objectContaining({ analytics_storage: 'denied' })]);
    expect(calls).toContainEqual(['config', 'G-ABC123', expect.objectContaining({ anonymize_ip: true })]);

    vi.useRealTimers();
  });
});

describe('setUserProperty / setAnalyticsEnabled', () => {
  it('setUserProperty non tocca gtag quando il tracciamento e\' disabilitato', () => {
    window.gtag = vi.fn();
    const instance = createAnalytics({ projectName: 'sito.it' });

    instance.analytics.setUserProperty('plan', 'pro');

    expect(window.gtag).not.toHaveBeenCalled();
  });

  it('setAnalyticsEnabled senza gtag in pagina non fa nulla', () => {
    const instance = createAnalytics({ projectName: 'sito.it' });

    expect(() => instance.analytics.setAnalyticsEnabled(true)).not.toThrow();
  });

  it('setAnalyticsEnabled(true) concede analytics_storage', () => {
    window.gtag = vi.fn();
    const instance = createAnalytics({ projectName: 'sito.it' });

    instance.analytics.setAnalyticsEnabled(true);

    expect(window.gtag).toHaveBeenCalledWith('consent', 'update', { analytics_storage: 'granted' });
  });
});
