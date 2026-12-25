const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @typedef {import('expo/metro-config').MetroConfig} MetroConfig */
/** @typedef {NonNullable<NonNullable<MetroConfig['server']>['enhanceMiddleware']>} EnhanceMiddleware */
/** @typedef {import('connect').NextHandleFunction} NextHandleFunction */

const config = getDefaultConfig(__dirname);
const tokenFile = path.resolve(__dirname, '..', '.swipe-token');

const enhance = config.server?.enhanceMiddleware;

/** @type {EnhanceMiddleware} */
const enhanceMiddleware = (middleware, server) => {
  const base = /** @type {NextHandleFunction} */ (enhance ? enhance(middleware, server) : middleware);
  /** @type {NextHandleFunction} */
  const serveToken = (req, res, next) => {
    const url = (req.url || '').split('?')[0];
    if (req.method === 'GET' && url === '/swipe-token') {
      try {
        const token = fs.readFileSync(tokenFile, 'utf8').trim();
        res.setHeader('content-type', 'text/plain');
        res.end(token);
      } catch {
        res.statusCode = 404;
        res.end('');
      }
      return;
    }
    base(req, res, next);
  };
  return serveToken;
};

/** @type {MetroConfig} */
module.exports = { ...config, server: { ...config.server, enhanceMiddleware } };
