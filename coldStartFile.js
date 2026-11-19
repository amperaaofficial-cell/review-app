/**
 * ============================================================================
 * coldStartFile.js
 * ============================================================================
 * 
 * Keep-Alive & Cold-Start Bypass Client for Amperaa Review Backend.
 * 
 * PURPOSE:
 * Pings the dedicated `/amperaa-cold-start-nerver-diese` backend endpoint
 * every 5 minutes with the verified `third_party_key` header.
 * 
 * This keeps:
 *  1. The Vercel serverless container execution environment warm & active.
 *  2. The MongoDB connection pool open and pre-warmed.
 *  3. First customer response times under 50-100ms instead of 30-60s.
 * 
 * NOTE:
 * This file contains ONLY the logic. It DOES NOT automatically execute on import.
 * You or another developer can import it into any service, run it via Node.js,
 * use it in a cron runner, or configure an external uptime monitor.
 * ============================================================================
 */

'use strict';

/**
 * Default Configuration
 */
const CONFIG = {
  // Replace with your live Vercel backend URL or set the AMPERAA_API_URL environment variable
  baseUrl: process.env.AMPERAA_API_URL || 'https://review-app-upgrade-emrgent-web-app.vercel.app',

  // Dedicated cold-start endpoint (also accessible at /api/amperaa-cold-start-nerver-diese)
  endpoint: '/amperaa-cold-start-nerver-diese',

  // Verified authentication key required in request headers
  thirdPartyKey:
    process.env.THIRD_PARTY_KEY ||
    'JNaUDKT}rmP@92Z6*#WUu1aQNdllbYh);vTW*Ty;QH41[3z,C]F=:P$F5M@3sZ(4XJx-[wcayWZg{Gy#f$)l)',

  // Ping interval: 5 minutes (300,000 milliseconds)
  intervalMs: 5 * 60 * 1000,

  // Request timeout: 15 seconds
  timeoutMs: 15000,
};

/**
 * Execute a single keep-alive ping to the cold start bypass endpoint.
 * 
 * @param {Object} [options] - Optional override parameters
 * @param {string} [options.baseUrl] - Base URL of the backend (e.g. 'https://my-app.vercel.app')
 * @param {string} [options.endpoint] - Endpoint path (defaults to '/amperaa-cold-start-nerver-diese')
 * @param {string} [options.thirdPartyKey] - The secret key string
 * @param {number} [options.timeoutMs] - Request timeout in ms (default 15000)
 * @param {string} [options.method] - HTTP method ('GET' or 'POST', default 'GET')
 * @returns {Promise<{success: boolean, data?: any, error?: string, roundtripMs: number}>}
 */
async function pingColdStart(options = {}) {
  const baseUrl = (options.baseUrl || CONFIG.baseUrl).replace(/\/$/, '');
  const endpoint = options.endpoint || CONFIG.endpoint;
  const targetUrl = `${baseUrl}${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;
  const key = options.thirdPartyKey || CONFIG.thirdPartyKey;
  const timeoutMs = options.timeoutMs || CONFIG.timeoutMs;
  const method = (options.method || 'GET').toUpperCase();

  const startTime = Date.now();

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await fetch(targetUrl, {
      method,
      headers: {
        'x-third-party-key': key,
        'Accept': 'application/json',
        'User-Agent': 'Amperaa-ColdStart-KeepAlive/1.0',
        'Cache-Control': 'no-cache, no-store',
      },
      signal: controller ? controller.signal : undefined,
    });

    const roundtripMs = Date.now() - startTime;
    const isJson = (response.headers.get('content-type') || '').includes('application/json');
    const responseData = isJson ? await response.json() : await response.text();

    if (!response.ok) {
      return {
        success: false,
        statusCode: response.status,
        roundtripMs,
        error: typeof responseData === 'object' ? responseData.error || responseData.detail : responseData,
        data: responseData,
      };
    }

    return {
      success: true,
      statusCode: response.status,
      roundtripMs,
      serverTimeMs: responseData.response_time_ms,
      dbLatencyMs: responseData.db_latency_ms,
      data: responseData,
    };
  } catch (err) {
    const roundtripMs = Date.now() - startTime;
    const isTimeout = err.name === 'AbortError';
    return {
      success: false,
      statusCode: isTimeout ? 408 : 0,
      roundtripMs,
      error: isTimeout ? `Request timed out after ${timeoutMs}ms` : err.message,
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Start a recurring scheduler that pings the endpoint every X minutes.
 * 
 * @param {Object} [options]
 * @param {number} [options.intervalMs] - Interval in ms (default 300,000 = 5 minutes)
 * @param {boolean} [options.immediate] - Whether to fire immediately upon start (default true)
 * @param {Function} [options.onResult] - Callback with result {success, roundtripMs, data, error}
 * @returns {NodeJS.Timeout} - Timer reference that can be passed to clearInterval()
 * 
 * @example
 * const { startKeepAliveScheduler } = require('./coldStartFile');
 * const timer = startKeepAliveScheduler({
 *   intervalMs: 5 * 60 * 1000,
 *   onResult: (res) => console.log('Keep-alive ping:', res)
 * });
 * // To stop later: clearInterval(timer);
 */
function startKeepAliveScheduler(options = {}) {
  const intervalMs = options.intervalMs || CONFIG.intervalMs;
  const immediate = options.immediate !== false;

  const defaultLogger = (result) => {
    const timestamp = new Date().toISOString();
    if (result.success) {
      console.log(
        `[${timestamp}] [ColdStart KeepAlive OK] ` +
        `Roundtrip: ${result.roundtripMs}ms | Server: ${result.serverTimeMs}ms | DB Ping: ${result.dbLatencyMs}ms`
      );
    } else {
      console.warn(
        `[${timestamp}] [ColdStart KeepAlive FAILED] ` +
        `Status: ${result.statusCode} | Error: ${result.error} (${result.roundtripMs}ms)`
      );
    }
  };

  const handler = async () => {
    const result = await pingColdStart(options);
    if (typeof options.onResult === 'function') {
      options.onResult(result);
    } else {
      defaultLogger(result);
    }
  };

  if (immediate) {
    handler().catch((err) => console.error('[ColdStart KeepAlive Error]:', err));
  }

  const timer = setInterval(handler, intervalMs);

  // Prevent this timer from keeping a Node process alive if it's the only remaining event
  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }

  return timer;
}

/**
 * Stop an active scheduler timer.
 * 
 * @param {NodeJS.Timeout} timer
 */
function stopKeepAliveScheduler(timer) {
  if (timer) clearInterval(timer);
}

// Module exports for CommonJS & ESM compatibility
module.exports = {
  CONFIG,
  pingColdStart,
  startKeepAliveScheduler,
  stopKeepAliveScheduler,
};

/*
 * ============================================================================
 * HOW TO USE THIS SCRIPT (FOR DEVELOPERS):
 * ============================================================================
 * 
 * OPTION 1: Node.js Background Process (PM2, Docker, or Standalone)
 * ----------------------------------------------------------------------------
 * const { startKeepAliveScheduler } = require('./coldStartFile');
 * 
 * // Keeps the backend server and MongoDB warm every 5 minutes
 * const timer = startKeepAliveScheduler({
 *   baseUrl: 'https://your-domain.vercel.app',
 *   intervalMs: 5 * 60 * 1000, // 5 minutes
 * });
 * 
 * 
 * OPTION 2: Single On-Demand Ping (e.g. AWS Lambda / Cloudflare Worker / Cron)
 * ----------------------------------------------------------------------------
 * const { pingColdStart } = require('./coldStartFile');
 * 
 * async function run() {
 *   const result = await pingColdStart({
 *     baseUrl: 'https://your-domain.vercel.app',
 *   });
 *   console.log('Result:', result);
 * }
 * run();
 * 
 * 
 * OPTION 3: Free Webhook / Uptime Monitor (No code setup)
 * ----------------------------------------------------------------------------
 * You can also configure free monitoring services (Cron-job.org, UptimeRobot, BetterStack):
 *   - Method: GET or POST
 *   - URL: https://your-domain.vercel.app/amperaa-cold-start-nerver-diese
 *   - Interval: Every 5 minutes
 *   - Header:
 *       x-third-party-key: JNaUDKT}rmP@92Z6*#WUu1aQNdllbYh);vTW*Ty;QH41[3z,C]F=:P$F5M@3sZ(4XJx-[wcayWZg{Gy#f$)l)
 * ============================================================================
 */
