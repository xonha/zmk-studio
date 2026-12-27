// Modified from upstream ZMK Studio by the unofficial plu.nz fork.
import { AppHeader } from "./AppHeader";

import { create_rpc_connection } from "@zmkfirmware/zmk-studio-ts-client";
import { call_rpc } from "./rpc/logging";

import type { Notification } from "@zmkfirmware/zmk-studio-ts-client/studio";
import { ConnectionState, ConnectionContext } from "./rpc/ConnectionContext";
import {
  Dispatch,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConnectModal, TransportFactory } from "./ConnectModal";

import type { RpcTransport } from "@zmkfirmware/zmk-studio-ts-client/transport/index";
import { connect as gatt_connect } from "@zmkfirmware/zmk-studio-ts-client/transport/gatt";
import { openPort, pickPort, useKnownPort } from "./serial";
import {
  connect as tauri_ble_connect,
  list_devices as ble_list_devices,
} from "./tauri/ble";
import {
  connect as tauri_serial_connect,
  list_devices as serial_list_devices,
} from "./tauri/serial";
import Keyboard from "./keyboard/Keyboard";
import { UndoRedoContext, useUndoRedo } from "./undoRedo";
import { usePub, useSub } from "./usePubSub";
import { LockState } from "@zmkfirmware/zmk-studio-ts-client/core";
import { LockStateContext } from "./rpc/LockStateContext";
import { UnlockModal } from "./UnlockModal";
import { valueAfter } from "./misc/async";
import { AppFooter } from "./AppFooter";
import { AboutModal } from "./AboutModal";
import { LicenseNoticeModal } from "./misc/LicenseNoticeModal";
import { useGitHubSync } from "./github/useGitHubSync";
import { readKeyboard } from "./github/readKeyboard";
import { GitHubMenu } from "./github/GitHubMenu";
import { GitHubDiffModal } from "./github/GitHubDiffModal";
import { GitHubSyncStatus } from "./github/GitHubSyncStatus";
import { loadConfig } from "./github/settings";
import { BehaviorsView } from "./behaviorsTab/BehaviorsView";
import { ViewTabs, type View } from "./behaviorsTab/ViewTabs";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: object;
  }
}

const TRANSPORTS: TransportFactory[] = [
  navigator.serial && { label: "USB", connect: pickPort },
  ...(navigator.bluetooth && navigator.userAgent.indexOf("Linux") >= 0
    ? [{ label: "BLE", connect: gatt_connect }]
    : []),
  ...(window.__TAURI_INTERNALS__
    ? [
        {
          label: "BLE",
          isWireless: true,
          pick_and_connect: {
            connect: tauri_ble_connect,
            list: ble_list_devices,
          },
        },
      ]
    : []),
  ...(window.__TAURI_INTERNALS__
    ? [
        {
          label: "USB",
          pick_and_connect: {
            connect: tauri_serial_connect,
            list: serial_list_devices,
          },
        },
      ]
    : []),
].filter((t) => t !== undefined);

async function listen_for_notifications(
  notification_stream: ReadableStream<Notification>,
  signal: AbortSignal
): Promise<void> {
  let reader = notification_stream.getReader();
  const onAbort = () => {
    reader.cancel();
    reader.releaseLock();
  };
  signal.addEventListener("abort", onAbort, { once: true });
  do {
    let pub = usePub();

    try {
      let { done, value } = await reader.read();
      if (done) {
        break;
      }

      if (!value) {
        continue;
      }

      console.log("Notification", value);
      pub("rpc_notification", value);

      const subsystem = Object.entries(value).find(
        ([_k, v]) => v !== undefined
      );
      if (!subsystem) {
        continue;
      }

      const [subId, subData] = subsystem;
      const event = Object.entries(subData).find(([_k, v]) => v !== undefined);

      if (!event) {
        continue;
      }

      const [eventName, eventData] = event;
      const topic = ["rpc_notification", subId, eventName].join(".");

      pub(topic, eventData);
    } catch (e) {
      signal.removeEventListener("abort", onAbort);
      reader.releaseLock();
      throw e;
    }
  } while (true);

  signal.removeEventListener("abort", onAbort);
  reader.releaseLock();
  notification_stream.cancel();
}

async function connect(
  transport: RpcTransport,
  setConn: Dispatch<ConnectionState>,
  setConnectedDeviceName: Dispatch<string | undefined>,
  abort: AbortController,
  quiet: boolean
) {
  const { signal } = abort;
  let conn = await create_rpc_connection(transport, { signal });

  // Frees the port, so that it can be opened again.
  const release = () => {
    abort.abort("Connection ended");
    transport.abortController.abort("Connection ended");
  };

  let details = await Promise.race([
    call_rpc(conn, { core: { getDeviceInfo: true } })
      .then((r) => r?.core?.getDeviceInfo)
      .catch((e) => {
        console.error("Failed first RPC call", e);
        return undefined;
      }),
    valueAfter(undefined, 1000),
  ]);

  if (!details) {
    release();
    // TODO: Show a proper toast/alert not using `window.alert`
    if (!quiet) {
      window.alert("Failed to connect to the chosen device");
    }
    return;
  }

  listen_for_notifications(conn.notification_readable, signal)
    .then(() => {
      release();
      setConnectedDeviceName(undefined);
      setConn({ conn: null });
    })
    .catch((_e) => {
      release();
      setConnectedDeviceName(undefined);
      setConn({ conn: null });
    });

  setConnectedDeviceName(details.name);
  setConn({ conn });
}

function App() {
  const [conn, setConn] = useState<ConnectionState>({ conn: null });
  const [connectedDeviceName, setConnectedDeviceName] = useState<
    string | undefined
  >(undefined);
  const [doIt, undo, redo, canUndo, canRedo, reset] = useUndoRedo();
  const [displayNames, setDisplayNames] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  // Kept across the redirect of signing in.
  const [view, setView] = useState<View>(() =>
    sessionStorage.getItem("view") === "behaviors" ? "behaviors" : "keymap"
  );
  useEffect(() => sessionStorage.setItem("view", view), [view]);
  // The behaviors are edited on GitHub, which the desktop app cannot reach.
  const behaviorsAvailable = !window.__TAURI_INTERNALS__;
  const [showAbout, setShowAbout] = useState(false);
  const [showLicenseNotice, setShowLicenseNotice] = useState(false);
  const [connectionAbort, setConnectionAbort] = useState(new AbortController());

  const [lockState, setLockState] = useState<LockState>(
    LockState.ZMK_STUDIO_CORE_LOCK_STATE_LOCKED
  );

  useSub("rpc_notification.core.lockStateChanged", (ls) => {
    setLockState(ls);
  });

  useEffect(() => {
    if (!conn) {
      reset();
      setLockState(LockState.ZMK_STUDIO_CORE_LOCK_STATE_LOCKED);
    }

    async function updateLockState() {
      if (!conn.conn) {
        return;
      }

      let locked_resp = await call_rpc(conn.conn, {
        core: { getLockState: true },
      });

      setLockState(
        locked_resp.core?.getLockState ||
          LockState.ZMK_STUDIO_CORE_LOCK_STATE_LOCKED
      );
    }

    updateLockState();
  }, [conn, setLockState]);

  const github = useGitHubSync();
  const { sync } = github;
  const githubConfig = loadConfig();

  const syncNow = useCallback(() => {
    const rpc = conn.conn;
    if (rpc) {
      sync(() => readKeyboard(rpc));
    }
  }, [conn, sync]);

  const save = useCallback(() => {
    async function doSave() {
      if (!conn.conn) {
        return;
      }

      let resp = await call_rpc(conn.conn, { keymap: { saveChanges: true } });
      if (!resp.keymap?.saveChanges || resp.keymap?.saveChanges.err) {
        console.error("Failed to save changes", resp.keymap?.saveChanges);
        return;
      }

      if (resp.keymap.saveChanges.ok) {
        syncNow();
      }
    }

    doSave();
  }, [conn, syncNow]);

  const discard = useCallback(() => {
    async function doDiscard() {
      if (!conn.conn) {
        return;
      }

      let resp = await call_rpc(conn.conn, {
        keymap: { discardChanges: true },
      });
      if (!resp.keymap?.discardChanges) {
        console.error("Failed to discard changes", resp);
      }

      reset();
      setConn({ conn: conn.conn });
    }

    doDiscard();
  }, [conn]);

  const resetSettings = useCallback(() => {
    async function doReset() {
      if (!conn.conn) {
        return;
      }

      let resp = await call_rpc(conn.conn, {
        core: { resetSettings: true },
      });
      if (!resp.core?.resetSettings) {
        console.error("Failed to settings reset", resp);
      }

      reset();
      setConn({ conn: conn.conn });
    }

    doReset();
  }, [conn]);

  const disconnect = useCallback(() => {
    async function doDisconnect() {
      if (!conn.conn) {
        return;
      }

      await conn.conn.request_writable.close();
      connectionAbort.abort("User disconnected");
      setConnectionAbort(new AbortController());
    }

    doDisconnect();
  }, [conn]);

  const connectTo = useCallback((t: RpcTransport, quiet = false) => {
    const ac = new AbortController();
    setConnectionAbort(ac);
    return connect(t, setConn, setConnectedDeviceName, ac, quiet);
  }, []);

  const busy = useRef(false);
  const { known, refreshKnown } = useKnownPort(async (port) => {
    if (busy.current || conn.conn) return;
    busy.current = true;
    try {
      await connectTo(await openPort(port), true);
    } catch (e) {
      // The user did not ask for this, and can still connect by hand.
      console.warn("Could not connect automatically", e);
    } finally {
      busy.current = false;
    }
  });

  const onConnect = useCallback(
    (t: RpcTransport) => {
      connectTo(t);
      refreshKnown();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connectTo]
  );

  const transports = useMemo(
    () =>
      known
        ? [
            { label: "Reconnect", connect: () => openPort(known) },
            ...TRANSPORTS.map((t) =>
              t.connect === pickPort ? { ...t, label: "Other USB device" } : t
            ),
          ]
        : TRANSPORTS,
    [known]
  );

  return (
    <ConnectionContext.Provider value={conn}>
      <LockStateContext.Provider value={lockState}>
        <UndoRedoContext.Provider value={doIt}>
          <UnlockModal />
          <ConnectModal
            open={!conn.conn && view === "keymap"}
            transports={transports}
            onTransportCreated={onConnect}
            onEditBehaviors={
              behaviorsAvailable ? () => setView("behaviors") : undefined
            }
          />
          <AboutModal open={showAbout} onClose={() => setShowAbout(false)} />
          <LicenseNoticeModal
            open={showLicenseNotice}
            onClose={() => setShowLicenseNotice(false)}
          />
          <GitHubDiffModal
            proposal={
              github.status.state === "confirm"
                ? github.status.proposal
                : undefined
            }
            target={`${githubConfig.repo} / ${githubConfig.branch} / ${githubConfig.path}`}
            onConfirm={github.confirm}
            onCancel={github.cancel}
          />
          <GitHubSyncStatus
            status={github.status}
            onReview={github.review}
            onDismiss={github.dismiss}
          />
          <div className="bg-base-100 text-base-content h-full max-h-[100vh] w-full max-w-[100vw] inline-grid grid-cols-[auto] grid-rows-[auto_1fr_auto] overflow-hidden">
            <div>
              <AppHeader
                connectedDeviceLabel={connectedDeviceName}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={undo}
                onRedo={redo}
                onSave={save}
                onDiscard={discard}
                onDisconnect={disconnect}
                onResetSettings={resetSettings}
                extraActions={
                  // Signing in needs the web server, which the desktop app lacks.
                  !window.__TAURI_INTERNALS__ && (
                    <GitHubMenu
                      onBuildFirmware={github.buildFirmware}
                      onSyncNow={syncNow}
                    />
                  )
                }
              />
              {behaviorsAvailable && (
                <ViewTabs view={view} onChange={setView} />
              )}
            </div>
            {/* Stays mounted, to keep its state while on another tab. */}
            <div
              className={
                view === "keymap" ? "grid min-h-0 min-w-0" : "hidden"
              }
            >
              <Keyboard displayNames={displayNames} />
            </div>
            {behaviorsAvailable && (
              <BehaviorsView
                active={view === "behaviors"}
                onDisplayNames={setDisplayNames}
              />
            )}
            <AppFooter
              onShowAbout={() => setShowAbout(true)}
              onShowLicenseNotice={() => setShowLicenseNotice(true)}
            />
          </div>
        </UndoRedoContext.Provider>
      </LockStateContext.Provider>
    </ConnectionContext.Provider>
  );
}

export default App;
