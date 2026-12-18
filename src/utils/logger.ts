import type { Payload } from 'payload'

const pluginLoggers = new WeakMap<Payload, any>()

/**
 * Get or create the plugin logger instance for this Payload instance
 * Uses PAYLOAD_MAILING_LOG_LEVEL environment variable to configure log level
 * Defaults to 'info' if not set
 *
 * Exported for the unit tests only; the plugin itself calls it from this file.
 * @internal
 */
export function getPluginLogger(payload: Payload) {
  let pluginLogger = pluginLoggers.get(payload)

  if (!pluginLogger && payload.logger) {
    const logLevel = process.env.PAYLOAD_MAILING_LOG_LEVEL || 'info'

    pluginLogger = payload.logger.child({
      level: logLevel,
      plugin: '@xtr-dev/payload-mailing'
    })

    // Reported at debug: this line describes the logger's own configuration,
    // not plugin activity, and at info it appeared once in every process that
    // loads the plugin (builds, migrations, job workers, each Next.js worker).
    pluginLogger.debug(`Logger initialized with level: ${logLevel}`)

    pluginLoggers.set(payload, pluginLogger)
  }

  // Fallback to console if logger not available (shouldn't happen in normal operation)
  if (!pluginLogger) {
    return {
      debug: (...args: any[]) => console.log('[MAILING DEBUG]', ...args),
      error: (...args: any[]) => console.error('[MAILING ERROR]', ...args),
      info: (...args: any[]) => console.log('[MAILING INFO]', ...args),
      warn: (...args: any[]) => console.warn('[MAILING WARN]', ...args),
    }
  }

  return pluginLogger
}

/**
 * Create a context-specific logger for a particular operation
 */
export function createContextLogger(payload: Payload, context: string) {
  const logger = getPluginLogger(payload)

  return {
    debug: (message: string, ...args: any[]) => logger.debug(`[${context}] ${message}`, ...args),
    error: (message: string, ...args: any[]) => logger.error(`[${context}] ${message}`, ...args),
    info: (message: string, ...args: any[]) => logger.info(`[${context}] ${message}`, ...args),
    warn: (message: string, ...args: any[]) => logger.warn(`[${context}] ${message}`, ...args),
  }
}