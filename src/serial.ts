import { useEffect, useRef, useState } from "react";
import type { RpcTransport } from "@zmkfirmware/zmk-studio-ts-client/transport/index";
import { UserCancelledError } from "@zmkfirmware/zmk-studio-ts-client/transport/errors";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

// The streams are unlocked shortly after a connection is aborted, and the port
// only closes once they are. Left open, it could not be used again.
async function closePort(port: SerialPort) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await port.close();
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === "InvalidStateError") return;
      await wait(50);
    }
  }
  console.warn("Could not close the serial port");
}

/** Opens a port the user has already allowed. */
export async function openPort(port: SerialPort): Promise<RpcTransport> {
  try {
    await port.open({ baudRate: 12500 });
  } catch (e) {
    console.error(e);
    throw new Error(
      "Failed to open the serial port. Check the permissions of the device and verify it is not in use by another tab or program."
    );
  }
  if (!port.readable || !port.writable) {
    await closePort(port);
    throw new Error("The serial port cannot be read or written.");
  }

  const abortController = new AbortController();
  abortController.signal.addEventListener("abort", () => closePort(port), {
    once: true,
  });

  return {
    label: "USB",
    abortController,
    readable: port.readable,
    writable: port.writable,
  };
}

/** Lets the user choose a port, which the browser then remembers. */
export async function pickPort(): Promise<RpcTransport> {
  let port: SerialPort;
  try {
    port = await navigator.serial.requestPort({});
  } catch (e) {
    if (e instanceof DOMException && e.name === "NotFoundError") {
      throw new UserCancelledError("No port was chosen", { cause: e });
    }
    throw e;
  }
  return openPort(port);
}

/**
 * The keyboard to connect to without asking: the only port that is both plugged
 * in and allowed. Calls `onFound` when the page opens and when it is plugged in,
 * but not after a disconnect, which the user may have asked for.
 */
export function useKnownPort(onFound: (port: SerialPort) => void) {
  const [known, setKnown] = useState<SerialPort>();
  const found = useRef(onFound);
  found.current = onFound;

  useEffect(() => {
    const serial = navigator.serial;
    if (!serial) return;
    let ignore = false;

    const refresh = async (connect: boolean) => {
      const ports = await serial.getPorts();
      if (ignore) return;
      const port = ports.length === 1 ? ports[0] : undefined;
      setKnown(port);
      if (port && connect) found.current(port);
    };
    const plugged = () => refresh(true);
    const changed = () => refresh(false);

    refresh(true);
    serial.addEventListener("connect", plugged);
    serial.addEventListener("disconnect", changed);
    return () => {
      ignore = true;
      serial.removeEventListener("connect", plugged);
      serial.removeEventListener("disconnect", changed);
    };
  }, []);

  /** To call after the user has chosen a port. */
  const refreshKnown = async () => {
    const ports = (await navigator.serial?.getPorts()) ?? [];
    setKnown(ports.length === 1 ? ports[0] : undefined);
  };

  return { known, refreshKnown };
}
