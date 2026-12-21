# homebridge-website-to-camera

**Homebridge plugin that shows a website as a camera in HomeKit.** It was built for the Google Maps traffic view, but works with any page: dashboards, weather radar, a status page.

[![NPM version](https://img.shields.io/npm/v/homebridge-website-to-camera.svg)](https://www.npmjs.com/package/homebridge-website-to-camera)
[![Downloads](https://img.shields.io/npm/dm/homebridge-website-to-camera.svg)](https://www.npmjs.com/package/homebridge-website-to-camera)
[![CI](https://github.com/werthdavid/homebridge-website-to-camera/actions/workflows/ci.yml/badge.svg)](https://github.com/werthdavid/homebridge-website-to-camera/actions/workflows/ci.yml)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://makeapullrequest.com)

<img width="350" src="https://werthdavid.github.io/homebridge-website-to-camera/sample.png" alt="A website shown as a camera in the Home app">

If you find my work useful you can buy me a coffee, I am very thankful for your support.

<a href="https://www.buymeacoffee.com/werthdavid" target="_blank"><img width="140" src="https://bmc-cdn.nyc3.digitaloceanspaces.com/BMC-button-images/custom_images/orange_img.png" alt="Buy Me A Coffee"></a>

## How it works

The plugin opens the website in a headless Chromium and takes a screenshot whenever HomeKit asks for a camera snapshot. The Home app shows that snapshot as the camera image and refreshes it regularly.

There is no video: tapping the camera keeps showing the snapshot. For real video, e.g. on Apple TV, see [Live mode](#live-mode).

## Requirements

* [Homebridge](https://homebridge.io) 1.8 or newer, including Homebridge 2
* Node.js 24 or newer
* Chromium or Chrome on the machine that runs Homebridge

## Installation

1. Install Chromium. On Debian and Raspberry Pi OS:

   ```
   sudo apt-get install chromium
   ```

   On older releases the package is called `chromium-browser`.

2. Find out where it was installed. You need this path if it is not `/usr/bin/chromium-browser`:

   ```
   which chromium chromium-browser
   ```

3. Install the plugin. In the Homebridge UI, open **Plugins**, search for `homebridge-website-to-camera` and install it. Or on the command line:

   ```
   npm install -g homebridge-website-to-camera
   ```

4. Configure at least one camera, see below, and restart Homebridge.

5. [Add the camera to the Home app](#adding-the-camera-to-the-home-app). It does not show up on its own.

## Configuration

You can use the settings form in the Homebridge UI or edit `config.json`. The platform goes into the `platforms` block:

```json
"platforms": [
  {
    "platform": "website-camera",
    "cameras": [
      {
        "name": "Website 1",
        "url": "https://github.com",
        "chromiumPath": "/usr/bin/chromium"
      }
    ]
  }
]
```

You can add as many cameras as you like. A complete file is in [config.example.json](config.example.json).

### Camera options

| Option | Default | Description |
| --- | --- | --- |
| `name` | required | Name of the camera. |
| `url` | required | The website to capture. |
| `id` | from `name` | Unique identifier of the camera. See the note below. |
| `chromiumPath` | `/usr/bin/chromium-browser` | Path to the Chromium or Chrome executable. |
| `scale` | `1.5` | The Home app asks for a snapshot size that depends on the device. The browser window is that size times `scale`. Usually best left alone. |
| `width` / `height` | | Fixed size of the browser window in pixels. Overrides `scale`. |
| `timeout` | `10000` | How long to wait for the page to finish loading, in milliseconds. After that the screenshot is taken anyway. |
| `renderTimeout` | `1` | Extra wait after the page has loaded, in milliseconds. Useful for pages that render with JavaScript. |
| `cacheTime` | off | Reuse a screenshot for this many seconds instead of taking a new one for every request. |
| `ignoreHTTPSErrors` | `false` | Accept invalid or self-signed certificates. |
| `jsFile` | | Full path of a JavaScript file that is injected into the page, e.g. to hide a cookie banner. |
| `live` | `false` | Enables [live mode](#live-mode). |
| `liveSnapshotInterval` | `1000` | Live mode: time between two frames, in milliseconds. |
| `liveRefreshInterval` | off | Live mode: reload the page this often, in milliseconds. |
| `livePort` | `8554` | Live mode: port of the stream server. Every live camera needs its own port. |

**About `id`:** without it, the identifier is built from the first characters of `name`. Cameras whose names start alike, e.g. `Traffic North` and `Traffic South`, then get the same identifier and the second one is skipped with an error in the log. Give those cameras an `id`. Do not change the `id` of a camera that is already paired, or its name if it has no `id`: HomeKit would see a new camera.

### Platform options

These go next to `cameras`.

| Option | Default | Description |
| --- | --- | --- |
| `debug` | `false` | Logs every snapshot and stream request. See [Logging](#logging). |

## Adding the camera to the Home app

Each camera is published as its own HomeKit accessory, separate from the Homebridge bridge. You have to add it once:

1. Look for this line in the Homebridge log. It contains the setup code:

   ```
   Please add [Website 1 1A2B] manually in Home app. Setup Code: 123-45-678
   ```

2. In the Home app, tap **+** and then **Add Accessory**.
3. Tap **More options…** and pick the camera.
4. Enter the setup code.

## Live mode

A HomeKit camera does two things: it delivers a still image as preview, and a video stream when you open it. This plugin only delivers the still image. Apple TV does not show the still image, it goes straight to the stream.

Sending video to HomeKit is a job for ffmpeg. In live mode this plugin therefore does not publish a camera itself. It serves the website as an MJPEG stream that [homebridge-camera-ffmpeg](https://github.com/homebridge-plugins/homebridge-camera-ffmpeg) turns into a HomeKit camera with video. You need to install that plugin as well.

```json
"platforms": [
  {
    "platform": "website-camera",
    "cameras": [
      {
        "name": "Website 1",
        "url": "https://github.com",
        "live": "true",
        "liveSnapshotInterval": 1000,
        "liveRefreshInterval": 60000,
        "livePort": 8554
      }
    ]
  },
  {
    "platform": "Camera-ffmpeg",
    "cameras": [
      {
        "name": "Website Camera",
        "videoConfig": {
          "source": "-i http://localhost:8554",
          "stillImageSource": "-i http://localhost:8554/still"
        }
      }
    ]
  }
]
```

The stream server offers two addresses:

* `http://localhost:8554` is the MJPEG stream at 1920x1080.
* `http://localhost:8554/still` is a single image.

`liveSnapshotInterval` sets the frame rate: `1000` is one frame per second, `33` is about 30 frames per second. Fast rates use a lot of CPU, the plugin is not optimized for video. A value of 1000 or more is a good choice.

## Logging

Every log line starts with the name of the camera. By default the plugin only logs what you need to know: Chromium starting, warnings such as a page that did not finish loading, and errors such as Chromium that could not be started.

For details, set `"debug": true` on the platform and restart Homebridge:

```json
"platforms": [
  {
    "platform": "website-camera",
    "debug": true,
    "cameras": [ ... ]
  }
]
```

The log then shows every request from HomeKit (`Snapshot requested`, `Stream requested`) and how long each snapshot took.

## Troubleshooting

**The camera does not show up in the Home app.**
It has to be added by hand, see [Adding the camera to the Home app](#adding-the-camera-to-the-home-app).

**The camera shows "No Response", or nothing happens after an update or after moving Homebridge.**
Turn on `debug`. If no `Snapshot requested` line appears while the camera is open in the Home app, HomeKit is not talking to the camera at all. Remove the camera from the Home app and add it again with the setup code from the log.

**`Could not start Chromium` in the log.**
`chromiumPath` does not point to a Chromium executable. Run `which chromium chromium-browser` and put the result into the config.

**The image is blank or incomplete.**
The screenshot was taken before the page was ready. Raise `timeout` for slow connections and `renderTimeout` for pages that build their content with JavaScript.

**The page uses a self-signed certificate.**
Set `ignoreHTTPSErrors` to `true`.

**A camera is skipped with "has the same identifier as".**
Two camera names start alike. Give the skipped camera an `id`.

If none of this helps, open an [issue](https://github.com/werthdavid/homebridge-website-to-camera/issues) and include the log with `debug` turned on.

## Development

```
npm install
npm test
```

The tests run without Chromium, against the Homebridge version that is installed in `node_modules`. CI runs them against Homebridge 1 and 2.

To release, bump the version in `package.json`, merge, and push a tag `vX.Y.Z`. The release workflow publishes to npm and creates the GitHub release.

## Background

The plugin uses [Puppeteer](https://pptr.dev) to drive Chromium. The browser is started with the first snapshot and reused for the following ones. It is restarted after five minutes to keep memory use down, and whenever it crashes. If Homebridge runs as root, Chromium is started without its sandbox, because it refuses to start otherwise.
