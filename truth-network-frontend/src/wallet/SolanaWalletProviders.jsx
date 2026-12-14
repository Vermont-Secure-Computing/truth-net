import React, { useMemo, useCallback } from "react";

import {
    ConnectionProvider,
    WalletProvider
} from "@solana/wallet-adapter-react";

import {
    WalletModalProvider
} from "@solana/wallet-adapter-react-ui";

import {
    PhantomWalletAdapter,
    SolflareWalletAdapter,
    TrustWalletAdapter,
    CoinbaseWalletAdapter,
    BitgetWalletAdapter,
    LedgerWalletAdapter,
    TrezorWalletAdapter,
    SafePalWalletAdapter,
    Coin98WalletAdapter,
    TokenPocketWalletAdapter,
    MathWalletAdapter
} from "@solana/wallet-adapter-wallets";

import { getConstants } from "../constants";

export function SolanaWalletProviders({ children }) {

    const endpoint = getConstants().DEFAULT_RPC_URL;

    const connectionConfig = useMemo(
        () => ({
            commitment: "confirmed",
            disableRetryOnRateLimit: true
        }),
        []
    );

    const wallets = useMemo(
        () => [
            new PhantomWalletAdapter(),
            new SolflareWalletAdapter(),
            new TrustWalletAdapter(),
            new CoinbaseWalletAdapter(),
            new BitgetWalletAdapter(),
            new LedgerWalletAdapter(),
            new TrezorWalletAdapter(),
            new SafePalWalletAdapter(),
            new Coin98WalletAdapter(),
            new TokenPocketWalletAdapter(),
            new MathWalletAdapter()
        ],
        []
    );

    const onError = useCallback((error, adapter) => {

        console.error("[Truth Network Wallet Error]", {
            wallet: adapter?.name,
            errorName: error.name,
            message: error.message,
            cause: error.cause
        });

        console.error(error);

    }, []);

    return (
        <ConnectionProvider
            endpoint={endpoint}
            config={connectionConfig}
        >
            <WalletProvider
                wallets={wallets}
                onError={onError}
                autoConnect={true}
            >
                <WalletModalProvider>
                    {children}
                </WalletModalProvider>
            </WalletProvider>
        </ConnectionProvider>
    );
}

export default SolanaWalletProviders;