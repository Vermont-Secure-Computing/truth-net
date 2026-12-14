import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Buffer } from "buffer";

import App from "./App";
import SolanaWalletProviders from "./wallet/SolanaWalletProviders";

import "@solana/wallet-adapter-react-ui/styles.css";
import "./index.css";

window.Buffer = Buffer;

const Root = () => {
    return (
        <BrowserRouter>
            <SolanaWalletProviders>
                <App />
            </SolanaWalletProviders>
        </BrowserRouter>
    );
};

ReactDOM.createRoot(
    document.getElementById("root")
).render(<Root />);