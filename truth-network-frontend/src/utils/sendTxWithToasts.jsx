import { toast } from "react-toastify";
import { getConstants } from "../constants";
import { confirmTransactionOnAllRpcs } from "./confirmWithFallback";

const { getExplorerTxUrl } = getConstants();

/**
 * Send a signed tx with toast notifications
 * @param {web3.Connection} connection
 * @param {object} wallet - wallet from useWallet()
 * @param {Transaction} tx - Anchor/solana Transaction
 * @param {string} successMsg
 * @param {object} signer - useTransactionSigner instance with mounted confirmation modal
 * @param {string} action - confirmation label
 */
export async function sendTxWithToasts(connection, wallet, tx, successMsg, signer, action = "Submit Transaction") {
  if (!wallet || !wallet.publicKey) {
    toast.error("⚠ Wallet not connected");
    throw new Error("Wallet not connected");
  }
  if (typeof signer?.prepare !== "function") {
    throw new Error("Transaction confirmation signer is required");
  }

  try {
    const raw = await signer.prepare(tx, action);
    const sig = await connection.sendRawTransaction(raw);

    toast.info(
      <div>
        Transaction submitted…{" "}
        <a
          href={getExplorerTxUrl(sig)}
          target="_blank"
          rel="noopener noreferrer"
          className="underline text-blue-500"
        >
          View on Explorer
        </a>
      </div>,
      { position: "top-center", autoClose: 4000 }
    );

    confirmTransactionOnAllRpcs(sig).then((confirmed) => {
      if (confirmed) {
        toast.success(
          <div>
            {successMsg}{" "}
            <a
              href={getExplorerTxUrl(sig)}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-blue-500"
            >
              View on Explorer
            </a>
          </div>,
          { position: "top-center", autoClose: 5000 }
        );
      } else {
        toast.warning(
          <div>
            Tx sent but not confirmed yet.{" "}
            <a
              href={getExplorerTxUrl(sig)}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-yellow-500"
            >
              Check Explorer
            </a>
          </div>,
          { position: "top-center", autoClose: 7000 }
        );
      }
    });

    return sig;
  } catch (err) {
    if (err?.message === "Signing cancelled") throw err;
    console.error("Transaction failed:", err);

    // ✅ Handle duplicate tx gracefully
    if (err.message?.includes("already been processed")) {
      const sigMatch = err.signature || err.txid || null; // some RPCs return this
      toast.info(
        <div>
          Transaction already processed.{" "}
          <a
            href={getExplorerTxUrl(sigMatch || "")}
            target="_blank"
            rel="noopener noreferrer"
            className="underline text-blue-500"
          >
            View on Explorer
          </a>
        </div>,
        { position: "top-center", autoClose: 6000 }
      );
      return sigMatch; // return so caller knows it's processed
    }

    toast.error(`Transaction failed: ${err.message}`, {
      position: "top-center",
    });
    throw err;
  }
}