import React, { useState, useRef } from "react";
import { createPortal } from "react-dom";

export default function TransactionConfirmModal({
  request,
  walletName,
  onAccept,
  onRefresh,
  onCancel,
}) {
  const [manual, setManual] = useState(false);
  const [signed, setSigned] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function run(fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e?.message || "Signing failed");
      setManual(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Confirm transaction"
        className="bg-white text-gray-900 rounded-xl p-5 w-full max-w-lg max-h-[90vh] overflow-y-auto space-y-4 shadow-xl"
      >
        <h2 className="text-xl font-semibold">Confirm Transaction</h2>
        <p>
          Action: <strong>{request.action}</strong>
        </p>
        <p className="text-sm break-all">Signer: {request.address}</p>
        <p className="text-sm text-gray-600">
          Last valid block height: {request.lastValidBlockHeight}
        </p>
        {error && (
          <p
            role="alert"
            className="bg-red-50 text-red-700 p-3 rounded break-words"
          >
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => onAccept("wallet"))}
          className="w-full bg-blue-600 text-white rounded-lg p-3 disabled:opacity-50"
        >
          {busy
            ? "Please wait..."
            : `Sign with ${walletName || "Connected Wallet"}`}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setManual((v) => !v)}
          className="w-full border rounded-lg p-3"
        >
          {manual ? "Hide Manual Signing" : "Sign Manually"}
        </button>
        {manual && (
          <div className="space-y-3">
            {request.action === "Reveal Vote" && (
              <p className="bg-amber-50 text-amber-900 p-3 rounded text-sm">
                This transaction contains your reveal password. Use only a
                trusted local signer. Never share it publicly or reuse this
                password for other votes or accounts.
              </p>
            )}
            <label className="block font-medium">
              Unsigned Transaction (Base64)
            </label>
            <textarea
              readOnly
              value={request.unsigned}
              rows={4}
              className="w-full border rounded p-2 font-mono text-xs"
            />
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                disabled={busy}
                className="border rounded p-2"
                onClick={() =>
                  run(() => navigator.clipboard.writeText(request.unsigned))
                }
              >
                Copy
              </button>
              <button
                type="button"
                disabled={busy}
                className="border rounded p-2"
                onClick={() => {
                  const url = URL.createObjectURL(
                    new Blob([request.unsigned], { type: "text/plain" }),
                  );
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "unsigned-transaction.txt";
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                Download
              </button>
            </div>
            <label className="block font-medium">
              Signed Transaction (Base64)
            </label>
            <textarea
              disabled={busy}
              value={signed}
              onChange={(e) => setSigned(e.target.value)}
              rows={4}
              placeholder="Paste signed transaction"
              className="w-full border rounded p-2 font-mono text-xs"
            />
            <button
              type="button"
              disabled={busy || !signed.trim()}
              onClick={() => run(() => onAccept("manual", signed))}
              className="w-full bg-green-600 text-white rounded p-3 disabled:opacity-50"
            >
              Verify & Broadcast
            </button>
          </div>
        )}
        {manual && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await onRefresh();
                  setSigned("");
                })
              }
              className="w-full border rounded p-2"
            >
              Generate Fresh Transaction
            </button>

            <p className="text-xs text-gray-600">
              Refreshing invalidates previous signatures. Sign the new
              transaction again.
            </p>
          </>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="w-full border rounded p-2"
        >
          Cancel
        </button>
      </div>
    </div>,
    document.body,
  );
}
