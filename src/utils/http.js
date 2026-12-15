/* eslint-disable no-console */

import fileUtils from './files.js';

const createHttpClient = (config = {}) => {
  const {
    hostname: defaultHostname,
    authHeader = 'Token',
    // Di default nessun token: dove tenerlo lo decide l'app, e non in localStorage
    // (un XSS lo leggerebbe).
    getToken = () => '',
    setToken = () => {},
    router = undefined,
    allowedExtensions = fileUtils.defaultExtensions,
    refreshEndpoint = undefined,
    logoutEndpoint = undefined,
    credentials = refreshEndpoint ? 'include' : 'same-origin',
    onError = (message) => alert(message),
    // Quando la sessione cade, il client revoca lato server (se logoutEndpoint
    // e' configurato) e azzera il token prima di chiamare questo hook.
    onSessionExpired = () => {
      alert('Sessione scaduta');
      if (router) router.push('/');
    }
  } = config;

  const createHeader = (session, file = false) => {
    let headers = {};
    if (file)
      headers['Accept'] = '*/*';
    else
      headers['Content-Type'] = 'application/json';
    if (session)
      headers[authHeader] = getToken();
    return headers;
  };

  // Access token scaduto -> il backend risponde 401. Proviamo a rinnovarlo una
  // volta col refresh token (cookie HttpOnly, viaggia con credentials), e in
  // caso di successo la richiesta originale viene ripetuta. Attivo solo quando
  // e' configurato refreshEndpoint: senza, il comportamento resta invariato.
  let refreshing = null;

  // Quando il token scade di solito ci sono piu' richieste in volo insieme
  // (es. una vista che carica piu' endpoint in parallelo): senza questa guardia
  // ognuna richiamerebbe expireSession per conto suo, moltiplicando alert e
  // revoke. Si riarma da sola alla prossima richiesta con sessione fatta con
  // un token valido, qualunque sia il modo in cui e' stato impostato
  // (setToken del client o assegnazione diretta dello store lato app).
  let sessionExpired = false;

  // Il refresh vale solo per il backend che possiede la sessione. Una chiamata
  // diretta a un altro host che risponde 401 non c'entra col nostro cookie:
  // rinnovare per quella significherebbe ruotare il token per il motivo
  // sbagliato.
  const ownsTheSession = (url) => String(url).startsWith(defaultHostname);

  const refreshAccessToken = () => {
    if (!refreshing) {
      const accessToken = getToken();
      refreshing = fetch(`${defaultHostname}${refreshEndpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { [authHeader]: accessToken } : {})
        },
        credentials
      }).then(response => response.ok ? response.json() : null)
        .then(data => {
          if (data && data.status === 'ok' && data.access_token) {
            setToken(data.access_token);
            return true;
          }
          return false;
        }).catch(() => false)
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  };

  // Il client considera chiusa la sessione: se sappiamo dove, diciamolo anche al
  // server, altrimenti il refresh token resta valido e utilizzabile.
  const revokeSession = () => {
    if (!logoutEndpoint)
      return Promise.resolve();
    return fetch(`${defaultHostname}${logoutEndpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials
    }).catch(() => {});
  };

  const expireSession = (data) => {
    if (sessionExpired)
      return;
    sessionExpired = true;
    revokeSession();
    setToken('');
    onSessionExpired(data);
  };

  const executeFetch = (url, fetchOptions, session, requestCredentials = credentials) => {
    if (session && getToken())
      sessionExpired = false;
    return fetch(url, { ...fetchOptions, credentials: requestCredentials }).then(response => {
      if (session && response.status === 401 && refreshEndpoint && ownsTheSession(url)) {
        const requestToken = fetchOptions.headers?.[authHeader];
        const currentToken = getToken();
        const renewal = currentToken && currentToken !== requestToken
          ? Promise.resolve(true)
          : refreshAccessToken();
        return renewal.then(renewed => {
          if (!renewed)
            return response;
          // Il body si rimanda com'e': una stringa JSON e' riusabile, e anche un
          // FormData puo' essere inviato piu' volte (non e' uno stream consumato).
          const retryHeaders = { ...fetchOptions.headers, [authHeader]: getToken() };
          return fetch(url, { ...fetchOptions, headers: retryHeaders, credentials: requestCredentials });
        });
      }
      return response;
    });
  };

  const sessionHandler = (data, func, session) => {
    if (session && data.status == 'session') {
      expireSession(data);
    } else {
      if (data && data.new_token)
        setToken(data.new_token);
      if (func)
        func(data);
    }
  };

  const makeRequest = (endpoint, method = 'GET', options = {}, func = null) => {
    const {
      session = true,
      hostname = undefined,
      body = undefined,
      params = undefined,
      credentials: requestCredentials = undefined
    } = options;

    const finalHostname = hostname || defaultHostname;
    const url = new URL(`${finalHostname}${endpoint}`);
    if (params)
      Object.keys(params).forEach(key => url.searchParams.append(key, params[key]));

    const fetchOptions = {
      method: method,
      headers: createHeader(session)
    };
    if (body !== undefined)
      fetchOptions.body = JSON.stringify(body);

    executeFetch(url, fetchOptions, session, requestCredentials || credentials).then(response => {
      if (session && response.status === 401) {
        expireSession({ status: 'session', message: 'Sessione scaduta' });
        return null;
      }
      if (!response.ok)
        throw new Error(`Errore nella risposta del server: ${response.status} - ${response.statusText}`);
      return response.json();
    }).then(data => {
      if (data)
        sessionHandler(data, func, session);
    }).catch(error => {
      console.error('Errore nella richiesta:', error);
    });
  };

  const isFilePart = (value) =>
    (typeof File !== 'undefined' && value instanceof File) ||
    (typeof Blob !== 'undefined' && value instanceof Blob);

  const extractFile = (value) => {
    if (isFilePart(value))
      return value;
    if (value && typeof value === 'object') {
      if (isFilePart(value.selectedFile))
        return value.selectedFile;
      if (isFilePart(value.selectedImage))
        return value.selectedImage;
    }
    return null;
  };

  const collectFiles = (key, value) => {
    if (Array.isArray(value)) {
      return value
        .map(item => extractFile(item))
        .filter(file => file)
        .map(file => ({ name: file.name || key, file }));
    }
    const file = extractFile(value);
    return file ? [{ name: key, file }] : [];
  };

  const uploadRequest = (endpoint, method = 'POST', options = {}, func = null) => {
    const {
      session = true,
      hostname = undefined,
      body = {},
      files = {},
      extensions = allowedExtensions,
      credentials: requestCredentials = undefined
    } = options;

    const finalHostname = hostname || defaultHostname;
    const entries = Object.keys(files).flatMap(key => collectFiles(key, files[key]));

    const fileError = fileUtils.validateFiles(entries.map(entry => entry.file), extensions);
    if (fileError) {
      onError(fileError);
      if (func) func({ status: 'ko', message: fileError });
      return;
    }

    const formData = new FormData();
    formData.append('data', JSON.stringify(body));
    entries.forEach(entry => formData.append(entry.name, entry.file));

    executeFetch(`${finalHostname}${endpoint}`, {
      method: method,
      headers: createHeader(session, true),
      body: formData
    }, session, requestCredentials || credentials).then(response => {
      if (session && response.status === 401) {
        expireSession({ status: 'session', message: 'Sessione scaduta' });
        return null;
      }
      if (!response.ok)
        throw new Error(`Errore nella risposta del server: ${response.status} - ${response.statusText}`);
      return response.json();
    }).then(data => {
      if (data)
        sessionHandler(data, func, session);
    }).catch(error => {
      console.error('Errore nella richiesta:', error);
    });
  };

  const downloadRequest = (endpoint, method = 'GET', options = {}, func = null) => {
    const {
      session = true,
      hostname = undefined,
      body = undefined,
      params = undefined
    } = options;

    const finalHostname = hostname || defaultHostname;
    let url, fetchOptions;
    if (method == 'GET') {
      url = new URL(`${finalHostname}${endpoint}`);
      if (params)
        Object.keys(params).forEach(key => url.searchParams.append(key, params[key]));
      fetchOptions = {
        method: 'GET',
        headers: createHeader(session)
      };
    } else {
      url = `${finalHostname}${endpoint}`;
      fetchOptions = {
        method: method,
        headers: createHeader(session),
        body: JSON.stringify(body)
      };
    }

    executeFetch(url, fetchOptions, session)
      .then(async response => {
        if (session && response.status === 401) {
          expireSession({ status: 'session', message: 'Sessione scaduta' });
          throw new Error('Sessione scaduta');
        }
        if (!response.ok)
          throw new Error(`Server error: ${response.status}`);

        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
          const data = await response.json();
          sessionHandler(data, (d) => {
            if (d.status === 'ko')
              onError(d.message || 'Errore durante il download');
          }, session);
          throw new Error('Server returned JSON instead of a file');
        }

        return response.blob();
      }).then(blob => {
        const objectUrl = URL.createObjectURL(blob);
        const tab = window.open(objectUrl, '_blank');

        if (!tab) {
          const a = document.createElement('a');
          a.href = objectUrl;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        }

        setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
      }).catch(error => {
        console.error('Errore nel download:', error);
      }).finally(() => {
        if (func) func();
      });
  };

  return {
    hostname: defaultHostname,
    makeRequest,
    uploadRequest,
    downloadRequest
  };
};


export default createHttpClient();
export { createHttpClient };
