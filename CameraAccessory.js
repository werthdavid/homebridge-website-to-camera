"use strict";

const packageJSON = require("./package.json");
const Camera = require("./CameraSource");
const CameraServer = require("./CameraServer");
const {createLogger} = require("./Logger");

const DEFAULT_NAME = "Website to Camera";

const isLive = (conf) => conf.live === true || conf.live === "true";

/**
 * Serial number of the accessory. The accessory UUID is derived from it, so it
 * must stay stable: changing it would make HomeKit see a new camera.
 */
function accessoryId(conf) {
    let id = conf.id || "";
    if (id === "") {
        for (let i = 0; i < conf.name.length; i++) {
            id += conf.name.charCodeAt(i).toString(10);
        }
    }
    return id.substring(0, 12);
}

module.exports = (hap, Accessory, log, {debug = false} = {}) => class CameraAccessory extends Accessory {
    constructor(conf) {
        conf = {...conf, name: (conf && conf.name) || DEFAULT_NAME};
        const id = accessoryId(conf);
        const uuid = hap.uuid.generate("homebridge-website-to-camera:" + id);
        super(conf.name, uuid, isLive(conf) ? hap.Categories.OTHER : hap.Categories.CAMERA);

        this.log = createLogger(log, {prefix: conf.name, debug});
        this.getService(hap.Service.AccessoryInformation)
            .setCharacteristic(hap.Characteristic.Manufacturer, "David")
            .setCharacteristic(hap.Characteristic.Model, "Website")
            .setCharacteristic(hap.Characteristic.SerialNumber, id)
            .setCharacteristic(hap.Characteristic.FirmwareRevision, packageJSON.version);
        this.on("identify", (paired, callback) => {
            this.log.info("Identify requested");
            if (callback) {
                callback();
            }
        });

        if (isLive(conf)) {
            this.cameraServer = new CameraServer(conf, this.log);
        } else {
            this.camera = new Camera(hap, conf, this.log);
            this.configureController(this.camera.createController());
        }
    }

    /** Releases browser and server. Called when Homebridge shuts down. */
    async close() {
        if (this.cameraServer) {
            await this.cameraServer.close();
        }
        if (this.camera) {
            await this.camera.close();
        }
    }
};
