import TransactionConfirmModal from "../wallet/TransactionConfirmModal";
import { useTransactionSigner } from "../wallet/useTransactionSigner";
import React, { useState, useMemo, useEffect } from "react";
import { PublicKey } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { Program, AnchorProvider, web3, BN } from "@coral-xyz/anchor";
import { toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useNavigate } from "react-router-dom";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { getConstants } from "../constants";
import { getIdls } from "../idl";
import { confirmTransactionOnAllRpcs } from "../utils/confirmWithFallback";

const { PROGRAM_ID, getWorkingRpcUrl, getExplorerTxUrl } = getConstants();

const QuestionForm = ({ triggerRefresh, onClose }) => {
  const { publicKey, signTransaction, signAllTransactions, wallet: connectedWallet } = useWallet();
  const [questionText, setQuestionText] = useState("");
  const [reward, setReward] = useState("");
  const [commitEndTime, setCommitEndTime] = useState(null);
  const [revealEndTime, setRevealEndTime] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [connection, setConnection] = useState(null);
    const signer = useTransactionSigner({ connection, publicKey, signTransaction });
  const [rpcUrl, setRpcUrl] = useState(null);

  const { truthNetworkIDL } = getIdls();
  const wallet = { publicKey, signTransaction, signAllTransactions };
  const provider = useMemo(() => {
    if (!connection) return null;
    return new AnchorProvider(connection, wallet, { preflightCommitment: "processed" });
  }, [connection, wallet]);
  const program = useMemo(() => {
    if (!provider) return null;
    return new Program(truthNetworkIDL, provider);
  }, [truthNetworkIDL, provider]);

  const navigate = useNavigate();

  useEffect(() => {
    (async () => {
      const rpc = await getWorkingRpcUrl();
      setRpcUrl(rpc);
  
      // if our backend proxy is selected, add the matching WS endpoint
      let wsEndpoint = null;
      if (rpc === "https://truth.it.com/rpc") {
        wsEndpoint = "wss://truth.it.com/rpc";
      }
  
      const conn = new web3.Connection(rpc, "confirmed", {
        wsEndpoint,
      });
      setConnection(conn);
    })();
  }, []);
  

  const createQuestion = async () => {
    if (!publicKey) {
      toast.warn("Please connect your wallet.", { position: "top-center" });
      return;
    }
    if (!program) {
      toast.error("Program is not initialized yet.", { position: "top-center" });
      return;
    }
    if (!questionText || !reward || !commitEndTime || !revealEndTime) {
      toast.warn("All fields are required.", { position: "top-center" });
      return;
    }

    setLoading(true);

    const rewardLamports = new BN(parseFloat(reward) * 1_000_000_000);
    const commitEndTimeTimestamp = new BN(Math.floor(new Date(commitEndTime).getTime() / 1000));
    const revealEndTimeTimestamp = new BN(Math.floor(new Date(revealEndTime).getTime() / 1000));

    let sig = null;

    try {
      // --- Question Counter PDA ---
      const [questionCounterPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("question_counter"), publicKey.toBuffer()],
        PROGRAM_ID
      );

      let questionCounterAccount = await program.account.questionCounter
        .fetch(questionCounterPDA)
        .catch(() => null);

      const instructions = [];
      let questionCount;

      // --- If no counter, initialize it ---
      if (!questionCounterAccount) {
        console.log("Question counter does not exist. Adding initializeCounter to transaction.");
        //toast.info("Initializing question counter...", { position: "top-center" });

        const initializeCounterTx = await program.methods
          .initializeCounter()
          .accounts({
            questionCounter: questionCounterPDA,
            asker: publicKey,
            systemProgram: web3.SystemProgram.programId,
          })
          .instruction();

        instructions.push(initializeCounterTx);

        //Newly initialized counter starts at 0.
        questionCount = new BN(0);
      } else {
        questionCount = new BN(questionCounterAccount.count);
      }

      const questionCountBuffer = questionCount.toArrayLike(Buffer, "le", 8);

      // --- Question PDA ---
      const [questionPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("question"), publicKey.toBuffer(), questionCountBuffer],
        PROGRAM_ID
      );

      // --- Vault PDA ---
      const [vaultPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), questionPDA.toBuffer()],
        PROGRAM_ID
      );

      const createQuestionIx = await program.methods
        .createQuestion(questionText, rewardLamports, commitEndTimeTimestamp, revealEndTimeTimestamp)
        .accounts({
          asker: publicKey,
          questionCounter: questionCounterPDA,
          question: questionPDA,
          vault: vaultPDA,
          systemProgram: web3.SystemProgram.programId,
        })
        .instruction();

      instructions.push(createQuestionIx);

      const tx = new web3.Transaction();

      for (const ix of instructions) {
        tx.add(ix);
      }



      console.log(`Sending one transaction containing ${instructions.length} instruction(s)`);

      const raw = await signer.prepare(tx, "Create Question");
      sig = await connection.sendRawTransaction(raw, {
        skipPreflight: false,
        maxRetries: 3,
      });

      const confirmed = await confirmTransactionOnAllRpcs(sig);
      if (!confirmed) {
        toast.warn(`Transaction submitted but not confirmed. Check Explorer: ${getExplorerTxUrl(sig)}`, { position: "top-center", autoClose: 8000 });
        return;
      }

      toast.success(
        <div>
          Event created!{" "}
          <a
            href={getExplorerTxUrl(sig)}
            target="_blank"
            rel="noopener noreferrer"
            className="underline text-blue-500"
          >
            View on Explorer
          </a>
        </div>,
        { position: "top-center", autoClose: 6000 }
      );

      window.dispatchEvent(new CustomEvent("questionCreated"));
      triggerRefresh();

      setQuestionText("");
      setReward("");
      setCommitEndTime(null);
      setRevealEndTime(null);
      onClose?.();
      navigate("/");
    } catch (error) {
          if (error?.message === "Signing cancelled") return;
      console.error("Create question error:", error);

      const createErrorMap = {
        "QuestionTooShort": "Your question is too short. Please write at least 10 characters.",
        "QuestionTooLong": "Your question is too long. Please shorten it to 150 characters or less.",
        "VotingEnded": "The commit end time has already passed. Pick a future time.",
        "InvalidTimeframe": "The reveal end time must be after the commit end time.",
        "RewardTooSmall": "Reward must be at least 0.05 SOL.",
        "signature verification failed": "Transaction signature failed (did you reject in your wallet?).",
        "insufficient funds": "Not enough SOL to create the question and fund the vault.",
      };

      let readable = "Unexpected error occurred";
      if (error?.message) {
        for (const key in createErrorMap) {
          if (error.message.includes(key)) {
            readable = createErrorMap[key];
            break;
          }
        }
        if (readable === "Unexpected error occurred") {
          readable = error.message;
        }
      }

      const sigErr = error.signature || error.txid || null;
      if (sigErr) {
        toast.error(
          <div>
            Failed to create event: {readable}{" "}
            <a
              href={getExplorerTxUrl(sigErr)}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-red-500"
            >
              View on Explorer
            </a>
          </div>,
          { position: "top-center", autoClose: 5000 }
        );
      } else {
        toast.error(`Failed to create event: ${readable}`, {
          position: "top-center",
          autoClose: 5000,
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = () => {
    if (!questionText || !reward || !commitEndTime || !revealEndTime) {
      toast.warn("⚠ All fields are required.", { position: "top-center" });
      return;
    }
    if (questionText.trim().length < 10) {
      toast.warn("⚠ Event must be at least 10 characters.", { position: "top-center" });
      return;
    }
    setShowModal(true);
  };

  const getMinTime = (selectedDate) => {
    const now = new Date();
    if (!selectedDate) return now;
    const selected = new Date(selectedDate);
    if (
      selected.getFullYear() === now.getFullYear() &&
      selected.getMonth() === now.getMonth() &&
      selected.getDate() === now.getDate()
    ) {
      return now;
    } else {
      const startOfDay = new Date(selected);
      startOfDay.setHours(0, 0, 0, 0);
      return startOfDay;
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-6">
        {signer.request && <TransactionConfirmModal
            request={signer.request}
            walletName={connectedWallet?.adapter?.name}
            onAccept={signer.accept}
            onRefresh={signer.refresh}
            onCancel={signer.cancel}
        />}
      <div className="flex flex-col gap-4">
        {/* Inputs … */}
        <div className="flex flex-col gap-4">
          {/* Question Input */}
          <input 
            type="text" 
            placeholder="Enter your event statement" 
            value={questionText} 
            onChange={(e) => setQuestionText(e.target.value)} 
            className="p-3 border rounded-lg w-full focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          {/* Reward Input */}
          <input 
            type="number" 
            placeholder="Reward (SOL)" 
            value={reward} 
            onChange={(e) => setReward(e.target.value)} 
            className="p-3 border rounded-lg w-full focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          {/* Commit End Time */}
          <DatePicker
            selected={commitEndTime}
            onChange={(date) => setCommitEndTime(date)}
            showTimeSelect
            timeIntervals={1}
            minDate={new Date()}
            minTime={getMinTime(commitEndTime)}
            maxTime={new Date(new Date().setHours(23, 59, 59, 999))}
            timeCaption="Time"
            dateFormat="yyyy-MM-dd HH:mm"
            placeholderText="Select commit end time"
            className="p-3 border rounded-lg w-full focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          {/* Reveal End Time */}
          <DatePicker
            selected={revealEndTime}
            onChange={(date) => setRevealEndTime(date)}
            showTimeSelect
            timeIntervals={1}
            minDate={new Date()}
            minTime={getMinTime(revealEndTime)}
            maxTime={new Date(new Date().setHours(23, 59, 59, 999))}
            timeCaption="Time"
            dateFormat="yyyy-MM-dd HH:mm"
            placeholderText="Select reveal end time"
            className="p-3 border rounded-lg w-full focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          {/* Submit Button */}
          <button 
            onClick={handleSubmit} 
            disabled={loading}
            className={`px-4 py-3 rounded-lg transition duration-300 ${loading ? "bg-gray-400 cursor-not-allowed" : "bg-blue-500 text-white hover:bg-blue-600"}`}
          >
            {loading ? (
              <span className="flex items-center justify-center">
                Submitting
                <span className="dot-animate">.</span>
                <span className="dot-animate dot2">.</span>
                <span className="dot-animate dot3">.</span>
              </span>
            ) : (
              "Submit"
            )}

          </button>
        </div>

      </div>

      {showModal && (
        <div className="fixed inset-0 flex items-center justify-center z-50" style={{ backgroundColor: "rgba(0, 0, 0, 0.4)" }}>
          <div className="bg-white p-6 rounded-lg shadow-lg text-center max-w-md w-full">
            <h2 className="text-xl font-semibold mb-4">Review Your Event</h2>
            <p className="mb-6 text-gray-700">
              Make sure you are phrasing your event as a <strong>True or False</strong> statement.
            </p>
            <div className="flex justify-center gap-4">
              <button
                onClick={() => {
                  setShowModal(false);
                  createQuestion();
                }}
                className="bg-blue-500 text-white px-6 py-2 rounded hover:bg-blue-600"
              >
                Okay, Proceed
              </button>
              <button
                onClick={() => setShowModal(false)}
                className="bg-gray-300 text-gray-700 px-6 py-2 rounded hover:bg-gray-400"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default QuestionForm;