"use strict";

const createCameraAccessory = require("./CameraAccessory");
const {describeError} = require("./Logger");

const PLUGIN_NAME = "homebridge-website-to-camera";
const PLATFORM_NAME = "website-camera";

class WebsiteCameraPlatform {
    constructor(log, config, api) {
        this.log = log;
        this.config = config || {};
        this.api = api;
        this.accessories = [];
        this.CameraAccessory = createCameraAccessory(api.hap, api.platformAccessory, log, {
            debug: this.config.debug === true
        });

        api.on("didFinishLaunching", () => this.didFinishLaunching());
        api.on("shutdown", () => this.shutdown());
    }

    // Cameras are published as external accessories and never restored from the cache.
    configureAccessory() {
    }

    didFinishLaunching() {
        const cameras = Array.isArray(this.config.cameras) ? this.config.cameras : [];
        if (cameras.length === 0) {
            this.log.warn("No cameras configured");
            return;
        }

        for (const conf of cameras) {
            const name = (conf && conf.name) || "(unnamed)";
            if (!conf || !conf.url) {
                this.log.error(`Camera "${name}" has no "url" and is skipped`);
                continue;
            }
            try {
                const accessory = new this.CameraAccessory(conf);
                // The identifier is built from the first characters of the name, so
                // cameras with similar names collide unless they have their own "id".
                const twin = this.accessories.find((other) => other.UUID === accessory.UUID);
                if (twin) {
                    this.log.error(`Camera "${name}" has the same identifier as "${twin.displayName}" and is skipped. `
                        + 'Give it a unique "id" in the config.');
                    accessory.close().catch(() => {});
                    continue;
                }
                this.accessories.push(accessory);
            } catch (error) {
                // One broken camera must not take the others down.
                this.log.error(`Camera "${name}" could not be set up: ${describeError(error)}`);
            }
        }

        if (this.accessories.length > 0) {
            this.api.publishExternalAccessories(PLUGIN_NAME, this.accessories);
            this.log.info(`Published ${this.accessories.length} camera(s)`);
        }
    }

    shutdown() {
        for (const accessory of this.accessories) {
            accessory.close().catch((error) => {
                this.log.debug(`Error during shutdown: ${describeError(error)}`);
            });
        }
    }
}

module.exports = (api) => {
    api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, WebsiteCameraPlatform);
};
