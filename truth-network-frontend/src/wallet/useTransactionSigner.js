import { useState, useRef, useEffect } from "react";
import { Transaction, ComputeBudgetProgram } from "@solana/web3.js";
import { Buffer } from "buffer";

// Maximum additional priority fee: 0.0001 SOL
const MAX_PRIORITY_FEE_LAMPORTS = 100_000n;
const MAX_COMPUTE_UNITS = 1_400_000;
const LIGHTHOUSE_PROGRAM_ID = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";

function isLighthouse(ix) {
  return ix.programId.toBase58() === LIGHTHOUSE_PROGRAM_ID;
}

// Restricted to the observed Solflare assertion layout; not a general decoder.
function validateLighthouseInstruction(ix, original) {
  if (ix.keys.length !== 1) {
    throw new Error("Unexpected Lighthouse accounts");
  }
  const account = ix.keys[0];
  if (!account.pubkey.equals(original.feePayer) ||
      !account.isSigner || !account.isWritable) {
    throw new Error("Unauthorized Lighthouse account or permissions");
  }
  const data = Buffer.from(ix.data);
  if (data.length !== 26 ||
      data.subarray(0, 4).toString("hex") !== "06050300" ||
      data.subarray(12).toString("hex") !== "0403000001000000000000000000") {
    throw new Error("Unsupported Lighthouse assertion");
  }
}

function isComputeBudget(ix) {
  return ix.programId.equals(ComputeBudgetProgram.programId);
}

function sameInstruction(a, b) {
  if (!a.programId.equals(b.programId)) return false;

  if (!Buffer.from(a.data).equals(Buffer.from(b.data))) {
    return false;
  }

  if (a.keys.length !== b.keys.length) return false;

  return a.keys.every((key, index) => {
    const other = b.keys[index];

    return (
      key.pubkey.equals(other.pubkey) &&
      key.isSigner === other.isSigner &&
      key.isWritable === other.isWritable
    );
  });
}

function validateWalletTransaction(original, signed) {
  // Fee payer must remain unchanged.
  if (!original.feePayer?.equals(signed.feePayer)) {
    throw new Error("Wallet changed the transaction fee payer");
  }

  // Blockhash must remain unchanged.
  if (original.recentBlockhash !== signed.recentBlockhash) {
    throw new Error("Wallet changed the transaction blockhash");
  }

  // Do not allow modifications to existing compute budget settings.
  if (original.instructions.some(isComputeBudget)) {
    throw new Error("Wallet modified a predefined compute budget");
  }

  const budgetInstructions = [];
  const applicationInstructions = [];
  const lighthouseInstructions = [];

  for (const ix of signed.instructions) {
    if (isComputeBudget(ix)) {
      budgetInstructions.push(ix);
    } else if (isLighthouse(ix)) {
      validateLighthouseInstruction(ix, original);
      if (applicationInstructions.length !== original.instructions.length) {
        throw new Error("Unexpected Lighthouse instruction position");
      }
      lighthouseInstructions.push(ix);
    } else {
      applicationInstructions.push(ix);
    }
  }
  if (lighthouseInstructions.length > 1) {
    throw new Error("Unexpected multiple Lighthouse instructions");
  }
  if (original.instructions.length !== applicationInstructions.length) {
    throw new Error("Wallet changed the transaction instructions");
  }

  for (let i = 0; i < original.instructions.length; i++) {
    if (
      !sameInstruction(original.instructions[i], applicationInstructions[i])
    ) {
      throw new Error("Wallet modified an original instruction");
    }
  }

  // Verify global account permissions and required signers.
  const originalMessage = original.compileMessage();
  const signedMessage = signed.compileMessage();

  const accountMap = (message) =>
    new Map(
      message.accountKeys.map((key, index) => [
        key.toBase58(),
        {
          signer: message.isAccountSigner(index),
          writable: message.isAccountWritable(index),
        },
      ]),
    );

  const originalAccounts = accountMap(originalMessage);
  const signedAccounts = accountMap(signedMessage);

  for (const [address, permissions] of originalAccounts) {
    const actual = signedAccounts.get(address);

    if (
      !actual ||
      actual.signer !== permissions.signer ||
      actual.writable !== permissions.writable
    ) {
      throw new Error("Wallet changed account permissions");
    }
  }

  const allowedAdditionalAccounts = new Set([
    ComputeBudgetProgram.programId.toBase58(),
  ]);
  if (lighthouseInstructions.length > 0) {
    allowedAdditionalAccounts.add(LIGHTHOUSE_PROGRAM_ID);
  }

  for (const [address, permissions] of signedAccounts) {
    if (!originalAccounts.has(address)) {
      if (
        !allowedAdditionalAccounts.has(address) ||
        permissions.signer ||
        permissions.writable
      ) {
        throw new Error("Wallet added an unauthorized account");
      }
    }
  }

  // Only allow SetComputeUnitLimit and SetComputeUnitPrice.
  let computeUnitLimit = null;
  let computeUnitPrice = null;

  for (const ix of budgetInstructions) {
    if (ix.keys.length !== 0) {
      throw new Error("Invalid compute budget accounts");
    }

    const data = Buffer.from(ix.data);

    // SetComputeUnitLimit
    if (data.length === 5 && data[0] === 2) {
      if (computeUnitLimit !== null) {
        throw new Error("Duplicate compute unit limit");
      }

      computeUnitLimit = data.readUInt32LE(1);

      if (computeUnitLimit === 0 || computeUnitLimit > MAX_COMPUTE_UNITS) {
        throw new Error("Invalid compute unit limit");
      }

      continue;
    }

    // SetComputeUnitPrice
    if (data.length === 9 && data[0] === 3) {
      if (computeUnitPrice !== null) {
        throw new Error("Duplicate compute unit price");
      }

      computeUnitPrice = data.readBigUInt64LE(1);
      continue;
    }

    throw new Error("Unsupported compute budget instruction");
  }

  // Calculate maximum additional priority fee.
  const units = BigInt(computeUnitLimit ?? MAX_COMPUTE_UNITS);

  const price = computeUnitPrice ?? 0n;

  const priorityFee = (units * price + 999_999n) / 1_000_000n;

  if (priorityFee > MAX_PRIORITY_FEE_LAMPORTS) {
    throw new Error(
      "Wallet priority fee exceeds the allowed maximum of 0.0001 SOL",
    );
  }

  if (import.meta.env.DEV) {
    console.info("Wallet transaction validated", {
      additionalInstructions:
        budgetInstructions.length + lighthouseInstructions.length,
      lighthouseInstructions: lighthouseInstructions.length,
      computeUnitLimit,
      computeUnitPrice: price.toString(),
      priorityFeeLamports: priorityFee.toString(),
    });
  }
}

export function useTransactionSigner({
  connection,
  publicKey,
  signTransaction,
}) {
  const [request, setRequest] = useState(null);

  const pending = useRef(null);
  const busy = useRef(false);
  const accepting = useRef(false);

  useEffect(
    () => () => {
      pending.current?.reject(new Error("Signing cancelled"));

      pending.current = null;
    },
    [],
  );

  async function prepare(tx, action) {
    if (pending.current || busy.current) {
      throw new Error("Signing already in progress");
    }

    if (!connection || !publicKey) {
      throw new Error("Connect your wallet first");
    }

    busy.current = true;

    try {
      const latest = await connection.getLatestBlockhash("confirmed");

      tx.feePayer = publicKey;
      tx.recentBlockhash = latest.blockhash;

      const unsigned = tx
        .serialize({
          requireAllSignatures: false,
          verifySignatures: false,
        })
        .toString("base64");

      return await new Promise((resolve, reject) => {
        const data = {
          action,
          unsigned,
          address: publicKey.toBase58(),
          lastValidBlockHeight: latest.lastValidBlockHeight,
          connection,
          resolve,
          reject,
        };

        pending.current = data;
        setRequest(data);
      });
    } finally {
      busy.current = false;
    }
  }

  function cancel() {
    const p = pending.current;

    if (!p) return;

    pending.current = null;
    setRequest(null);

    p.reject(new Error("Signing cancelled"));
  }

  async function assertCurrent(p) {
    if (pending.current !== p) {
      throw new Error("Signing request changed");
    }

    const blockHeight = await p.connection.getBlockHeight("confirmed");

    if (blockHeight > p.lastValidBlockHeight) {
      throw new Error(
        "Transaction expired. Generate a fresh transaction and sign again.",
      );
    }

    if (pending.current !== p) {
      throw new Error("Signing request changed");
    }
  }

  async function refresh() {
    if (accepting.current) {
      throw new Error("Signing already in progress");
    }

    const p = pending.current;

    if (!p) return;

    const tx = Transaction.from(Buffer.from(p.unsigned, "base64"));

    const latest = await p.connection.getLatestBlockhash("confirmed");

    if (pending.current !== p || accepting.current) {
      throw new Error("Signing request changed");
    }

    tx.recentBlockhash = latest.blockhash;

    const next = {
      ...p,
      unsigned: tx
        .serialize({
          requireAllSignatures: false,
          verifySignatures: false,
        })
        .toString("base64"),

      lastValidBlockHeight: latest.lastValidBlockHeight,
    };

    pending.current = next;
    setRequest(next);
  }

  async function accept(mode, encoded) {
    const p = pending.current;

    if (!p) {
      throw new Error("No pending transaction");
    }

    if (accepting.current) {
      throw new Error("Signing already in progress");
    }

    accepting.current = true;

    try {
      await assertCurrent(p);

      const original = Transaction.from(Buffer.from(p.unsigned, "base64"));

      let signed;

      if (mode === "wallet") {
        if (!signTransaction || publicKey?.toBase58() !== p.address) {
          throw new Error(
            "Connect the original signer wallet or sign manually",
          );
        }

        signed = await signTransaction(
          Transaction.from(Buffer.from(p.unsigned, "base64")),
        );
      } else {
        if (!encoded?.trim()) {
          throw new Error("Enter the signed transaction");
        }

        signed = Transaction.from(Buffer.from(encoded.trim(), "base64"));
      }

      const originalMessage = Buffer.from(original.serializeMessage());

      const signedMessage = Buffer.from(signed.serializeMessage());

      const exactMatch = originalMessage.equals(signedMessage);

      if (!exactMatch) {
        if (mode === "wallet") {
          // Allow strictly validated wallet modifications.
          validateWalletTransaction(original, signed);
        } else {
          // Manual signing requires an exact match.
          throw new Error(
            "Signed transaction does not match the original transaction",
          );
        }
      }

      if (!signed.verifySignatures(true)) {
        throw new Error("Missing or invalid required signatures");
      }

      await assertCurrent(p);

      const raw = signed.serialize({
        requireAllSignatures: true,
        verifySignatures: true,
      });

      pending.current = null;
      setRequest(null);

      p.resolve(raw);
    } finally {
      accepting.current = false;
    }
  }

  return {
    request,
    prepare,
    cancel,
    refresh,
    accept,
  };
}