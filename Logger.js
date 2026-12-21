"use strict";

/**
 * Wraps a Homebridge logger so that every line carries the camera name.
 *
 * Homebridge only prints debug lines when it runs in debug mode. With
 * `debug: true` in the plugin config, debug lines are printed at info level
 * instead, so users can collect detailed logs without restarting Homebridge
 * in debug mode.
 */
function createLogger(log, {prefix, debug = false} = {}) {
    const format = (message) => (prefix ? `[${prefix}] ${message}` : String(message));

    return {
        info: (message) => log.info(format(message)),
        warn: (message) => log.warn(format(message)),
        error: (message) => log.error(format(message)),
        debug: (message) => (debug ? log.info(format(message)) : log.debug(format(message)))
    };
}

/** Turns anything that was thrown into a readable one-line message. */
function describeError(error) {
    if (error instanceof Error) {
        return error.message;
    }
    return String(error);
}

module.exports = {createLogger, describeError};
