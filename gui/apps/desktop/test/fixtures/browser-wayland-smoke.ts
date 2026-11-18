import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { app, BrowserWindow } from "electron";
import { createDesktopBrowserViewManager } from "../../src/desktop-browser-view.js";
import { captureDesktopBrowserCdpScreenshot } from "../../src/desktop-browser-capture.js";

async function main() {
  app.setPath("userData", join(process.argv.at(-1)!, "profile"));
  app.on("window-all-closed", () => {});
  await app.whenReady();
  const server = createServer((_request, response) => {
    response.end(
      '<body style="background:#125b98;color:white"><h1>SegmentDock capture test</h1><button onclick="this.textContent=\'Done\'">Run</button></body>',
    );
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const window = new BrowserWindow({ width: 700, height: 500, show: true });
  await window.loadURL(
    "data:text/html,<h1>SegmentDock browser capture smoke</h1>",
  );
  const manager = createDesktopBrowserViewManager({
    dispatchAppCommand: () => {},
    focusHostWebContents: () => {},
    resolveAppCommand: () => null,
  });
  try {
    for (const visible of [true, false]) {
      const tab = manager.createTab({
        hostWindow: window,
        tabId: String(visible),
        threadId: "smoke",
        url: `http://127.0.0.1:${address.port}/`,
        profile: { kind: "automation", id: "smoke" },
        viewport: { width: 600, height: 400 },
      });
      manager.setVisibleWithoutFocus({
        hostWindow: window,
        request: { tabId: tab.tabId, visible },
      });
      const contents = manager
        .getAutomationTabs({
          hostWebContentsId: window.webContents.id,
          threadId: "smoke",
        })
        .find((item) => item.tabId === tab.tabId)!.webContents;
      if (contents.isLoading()) await once(contents, "did-finish-load");
      console.log("capture", visible);
      for (let i = 0; i < 20; i++) {
        window.setSize(700 + (i % 4) * 10, 500 + (i % 3) * 10);
        const image = await manager.captureTab({
          ...tab,
          hostWebContentsId: window.webContents.id,
          maxWidth: 600,
          maxHeight: 400,
          quality: 80,
        });
        assert(image.data.length > 1000);
        assert(image.width > 0 && image.height > 0);
      }
      contents.debugger.attach("1.3");
      await contents.debugger.sendCommand("Runtime.evaluate", {
        expression: "document.querySelector('button').click()",
      });
      const shot = await captureDesktopBrowserCdpScreenshot(contents, {
        format: "jpeg",
        captureBeyondViewport: false,
      });
      assert(typeof shot.data === "string" && shot.data.length > 1000);
      contents.debugger.detach();
      manager.beginWindowResize(window);
      await new Promise((resolve) => setTimeout(resolve, 100));
      manager.endWindowResize(window);
      manager.closeTab({ ...tab, hostWebContentsId: window.webContents.id });
    }
    console.log(
      JSON.stringify({
        passed: true,
        electron: process.versions.electron,
        platform: app.commandLine.getSwitchValue("ozone-platform"),
        captures: 42,
        hiddenAndVisible: true,
        resizeAndClose: true,
      }),
    );
  } finally {
    manager.destroyAll();
    window.destroy();
    server.close();
    app.quit();
  }
}
void main().catch((error) => {
  console.error(error);
  app.exit(1);
});
