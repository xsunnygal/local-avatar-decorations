/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button, LinkButton } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { React } from "@webpack/common";

import { beginRelayVerification, changeRelaySharing, claimRelayVerification, connectRelay, disconnectRelay, inspectRelay, useSyncStatus } from "./relayClient";
import type { RelayPairing } from "./relayClient";
import { currentUserId, isEnabled } from "./state";

export const RelaySettings = ErrorBoundary.wrap(() => {
    const status = useSyncStatus();
    const [address, setAddress] = React.useState("");
    const [credential, setCredential] = React.useState("");
    const [keyMode, setKeyMode] = React.useState(false);
    const [pairing, setPairing] = React.useState<RelayPairing>();
    const [waiting, setWaiting] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState("");
    const [error, setError] = React.useState("");
    const addressId = React.useId();
    const keyId = React.useId();
    const userId = currentUserId();

    React.useEffect(() => {
        if (status.addressHint) setAddress(previous => previous || status.addressHint!);
    }, [status.addressHint]);
    React.useEffect(() => {
        setPairing(undefined);
        setWaiting(false);
        setCredential("");
        setKeyMode(false);
        setError("");
    }, [userId]);

    React.useEffect(() => {
        if (!pairing || !waiting) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function poll(pair: RelayPairing) {
            if (controller.signal.aborted) return;
            try {
                const done = await claimRelayVerification(pair, controller.signal);
                if (controller.signal.aborted) return;
                if (done) {
                    setError("");
                    setWaiting(false);
                    setPairing(undefined);
                } else {
                    timer = setTimeout(() => void poll(pair), 2500);
                }
            } catch (error) {
                if (controller.signal.aborted) return;
                setWaiting(false);
                setPairing(undefined);
                setError(error instanceof Error ? error.message : "Couldn't finish Discord verification.");
            }
        }
        void poll(pairing);
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [pairing, waiting]);

    async function run(action: () => Promise<string | void>) {
        if (busy) return;
        setBusy(true);
        setError("");
        setNotice("");
        try {
            const message = await action();
            if (message) setNotice(message);
        } catch (error) {
            setError(error instanceof TypeError ? "Can't reach the relay. Check its address and HTTPS certificate."
                : error instanceof Error ? error.message : "Couldn't update sync settings.");
        } finally {
            setBusy(false);
        }
    }

    return <section className="vc-lad-panel vc-lad-relay" aria-label="Decoration Sync">
        <h3 className="vc-lad-title">Decoration Sync</h3>
        <p className="vc-lad-muted">Everyone using the same relay can see each other’s shared looks.</p>
        {!isEnabled() || !userId ? <p>Enable the plugin and sign in to use sync.</p> : status.origin ? <>
            <p className="vc-lad-secondary-text">{status.origin}</p>
            <label className="vc-lad-row">
                <input type="checkbox" checked={!!status.share} disabled={busy || status.peers == null && !status.share}
                    onChange={event => {
                        const checked = event.currentTarget.checked;
                        void run(() => changeRelaySharing(checked));
                    }} /> Share my look
            </label>
            <div className="vc-lad-actions">
                <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(disconnectRelay)}>Disconnect</Button>
            </div>
            {status.peers != null && <p className="vc-lad-muted">{status.peers} fwiends sharing their looks</p>}
        </> : pairing ? <>
            <p>Use the same Discord account as Vesktop. After verification, turn on Share my look if you want to share your wardrobe across this relay.</p>
            <div className="vc-lad-actions">
                <LinkButton href={pairing.authorizeUrl} variant="primary" rel="noopener noreferrer"
                    onClick={event => {
                        setError("");
                        setWaiting(true);
                        if (!IS_WEB && VencordNative.native.openExternal) {
                            event.preventDefault();
                            void VencordNative.native.openExternal(pairing.authorizeUrl).catch(() => {
                                setError("Couldn't open your browser. Copy the Verify with Discord link and open it there.");
                            });
                        }
                    }}>Verify with Discord</LinkButton>
                <Button variant="secondary" type="button" onClick={() => { setPairing(undefined); setWaiting(false); }}>Cancel</Button>
            </div>
            {waiting && <p className="vc-lad-muted" role="status">Waiting for Discord authorization…</p>}
        </> : <form className="vc-lad-form" onSubmit={event => {
            event.preventDefault();
            void run(async () => {
                if (keyMode) {
                    await connectRelay(address, credential);
                    setCredential("");
                    setKeyMode(false);
                } else {
                    const mode = await inspectRelay(address);
                    if (mode === "key") setKeyMode(true);
                    else if (mode === "discord") setPairing(await beginRelayVerification(address));
                }
            });
        }}>
            <label htmlFor={addressId}>Relay address</label>
            <input id={addressId} value={address} disabled={busy} autoComplete="off" spellCheck={false} placeholder="host:port"
                onChange={event => { setAddress(event.currentTarget.value); setKeyMode(false); setCredential(""); }} />
            {keyMode && <>
                <label htmlFor={keyId}>Private relay access key</label>
                <input id={keyId} type="password" value={credential} disabled={busy} autoComplete="off"
                    onChange={event => setCredential(event.currentTarget.value)} />
            </>}
            <div className="vc-lad-actions">
                <Button type="submit" disabled={busy || !address.trim() || keyMode && !credential.trim()}>Connect</Button>
            </div>
        </form>}
        {error && <p className="vc-lad-error" role="alert">{error}</p>}
        {(busy || notice || status.detail) && <p className="vc-lad-muted" role="status">{busy ? "Updating relay settings…" : notice || status.detail}</p>}
    </section>;
}, { noop: false });
