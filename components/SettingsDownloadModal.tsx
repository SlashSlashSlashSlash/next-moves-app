'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Laptop,
  RotateCcw,
  Save,
  ShieldCheck,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { usePWAInstall } from '@/hooks/usePWAInstall';
import type { MlSnapshotRecord } from '@/lib/swarm-warmup';
import {
  downloadSnapshotJsonFile,
  parseImportedSnapshotJson,
} from '@/lib/snapshot-storage';

interface SettingsDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  countryName: string;
  savedSnapshots: MlSnapshotRecord[];
  onSaveSnapshotNow: () => void;
  onRestoreSnapshot: (snap: MlSnapshotRecord) => void;
  onImportSnapshot: (snap: MlSnapshotRecord) => void;
}

export function SettingsDownloadModal({
  isOpen,
  onClose,
  countryName,
  savedSnapshots,
  onSaveSnapshotNow,
  onRestoreSnapshot,
  onImportSnapshot,
}: SettingsDownloadModalProps) {
  const { isInstallable, isInstalled, isIOS, isOnline, install } = usePWAInstall();
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null);
  const [downloadIsError, setDownloadIsError] = useState<boolean>(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState<boolean>(false);
  const [showMobileGuide, setShowMobileGuide] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const originParam =
    typeof window !== 'undefined'
      ? encodeURIComponent(window.location.origin)
      : '';
  const electronUrl = `/api/download/desktop?target=electron-pc${
    originParam ? `&origin=${originParam}` : ''
  }`;
  const mobileHtmlUrl = `/api/download/desktop?target=mobile-offline${
    originParam ? `&origin=${originParam}` : ''
  }`;

  const handleElectronDownload = async () => {
    if (isDownloadingZip) return;
    setIsDownloadingZip(true);
    setDownloadIsError(false);
    setDownloadStatus('Downloading and verifying Next Moves Desktop (.zip)...');

    try {
      const res = await fetch(electronUrl, { cache: 'no-store' });
      if (!res.ok) {
        setDownloadIsError(true);
        setDownloadStatus(
          `Desktop download failed (HTTP ${res.status}): unable to retrieve .zip bundle.`
        );
        return;
      }

      const blob = await res.blob();
      if (blob.size < 4) {
        setDownloadIsError(true);
        setDownloadStatus(
          'Archive integrity verification failed: downloaded file is empty or truncated.'
        );
        return;
      }

      const headerBytes = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      const isValidPkZip =
        headerBytes.length === 4 &&
        headerBytes[0] === 0x50 &&
        headerBytes[1] === 0x4b &&
        headerBytes[2] === 0x03 &&
        headerBytes[3] === 0x04;

      if (!isValidPkZip) {
        setDownloadIsError(true);
        setDownloadStatus(
          'Archive integrity verification failed: missing PKZIP magic signature (0x50, 0x4B, 0x03, 0x04).'
        );
        return;
      }

      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = 'next-moves-electron-desktop.zip';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
      }, 2500);

      setDownloadIsError(false);
      setDownloadStatus(
        `Verified PKZIP signature & downloaded next-moves-electron-desktop.zip (${(
          blob.size / 1024
        ).toFixed(1)} KB) — extract and run launch-windows.bat or ./launch-mac-linux.sh.`
      );
    } catch (err) {
      setDownloadIsError(true);
      setDownloadStatus(
        `Desktop .zip verification error: ${
          err instanceof Error ? err.message : 'network request failed'
        }.`
      );
    } finally {
      setIsDownloadingZip(false);
    }
  };

  const handleMobileAction = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        setDownloadIsError(false);
        setDownloadStatus('Next Moves added to your device home screen.');
        return;
      }
    }
    setShowMobileGuide((prev) => !prev);
  };

  const handleMobileHtmlDownload = () => {
    setDownloadIsError(false);
    setDownloadStatus('Preparing Next Moves Mobile companion...');
    const link = document.createElement('a');
    link.href = mobileHtmlUrl;
    link.download = 'next-moves-mobile-app.html';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => {
      setDownloadIsError(false);
      setDownloadStatus(
        'Downloaded next-moves-mobile-app.html — open on phone or pin via browser Add to Home Screen.'
      );
    }, 350);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedSnapshotJson(text);
      if (!parsed) {
        setDownloadIsError(true);
        setDownloadStatus('Selected file is not a valid Next Moves ML snapshot JSON.');
        return;
      }
      onImportSnapshot(parsed);
      setDownloadIsError(false);
      setDownloadStatus(
        `Imported & restored ML snapshot (${parsed.accuracyPct.toFixed(0)}% accuracy · ${parsed.countryName}).`
      );
    } catch {
      setDownloadIsError(true);
      setDownloadStatus('Unable to read snapshot file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#121212]/50 p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        className="w-full max-w-[580px] max-h-[90vh] overflow-y-auto rounded-2xl bg-[#FFFFFF] border border-[#E5E5E5] shadow-2xl p-6 text-[#121212]"
      >
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-[#E5E5E5]">
          <div>
            <p className="text-[11px] uppercase tracking-[0.16em] text-[#5A5A5A] font-sans">
              Next Moves
            </p>
            <h2
              id="settings-modal-title"
              className="mt-0.5 font-display text-2xl font-semibold text-[#121212]"
            >
              Edition Settings &amp; Saved ML Snapshots
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close desk settings"
            className="p-2 text-[#5A5A5A] hover:text-[#121212] hover:bg-[#F5F4F0] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Plain-Language Settings Overview */}
        <div className="mt-4 space-y-2.5 text-sm font-sans text-[#5A5A5A]">
          <div className="flex items-center justify-between py-2 border-b border-[#F0EFEA]">
            <span>Country Edition</span>
            <span className="text-[#121212] font-medium">{countryName}</span>
          </div>
          <div className="flex items-center justify-between py-2 border-b border-[#F0EFEA]">
            <span>Front Page Ranking</span>
            <span className="text-[#121212] font-medium">Refreshed every 5 seconds</span>
          </div>
          <div className="flex items-center justify-between py-2 border-b border-[#F0EFEA]">
            <span className="flex items-center gap-1.5 text-[#121212]">
              <ShieldCheck className="w-4 h-4" />
              Publication Mode
            </span>
            <span className="text-[#121212] font-medium">Read-only news (no trading)</span>
          </div>
          <div className="flex items-center justify-between py-2 border-b border-[#F0EFEA]">
            <span>Connection</span>
            <span className="text-[#121212] font-medium">
              {isOnline ? 'Live updates active' : 'Offline reading mode'}
            </span>
          </div>
        </div>

        {/* Persistent Cross-Session & Local ML Snapshots */}
        <div className="mt-6 pt-4 border-t border-[#E5E5E5]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-[#6D28D9] font-sans font-semibold">
                <Database className="w-3.5 h-3.5" />
                <span>Saved ML Snapshots ({savedSnapshots.length})</span>
              </p>
              <p className="mt-0.5 text-xs text-[#5A5A5A] font-sans">
                Snapshots stay saved automatically across visits and can be exported locally as JSON.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onSaveSnapshotNow();
                  setDownloadIsError(false);
                  setDownloadStatus('Saved new ML swarm snapshot to browser & server memory.');
                }}
                className="inline-flex items-center gap-1.5 bg-[#6D28D9] text-[#FFFFFF] px-2.5 py-1.5 text-xs font-sans font-medium hover:bg-[#5B21B6] transition-colors cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Snapshot Now</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 border border-[#D4D4D4] bg-[#FFFFFF] text-[#121212] px-2.5 py-1.5 text-xs font-sans font-medium hover:bg-[#FAF9F6] transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import (.json)</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportFile}
                className="hidden"
              />
            </div>
          </div>

          <div
            data-testid="saved-snapshots-list"
            className="mt-3 max-h-[210px] overflow-y-auto border border-[#E5E5E5] divide-y divide-[#F0EFEA] bg-[#FAF9F6]"
          >
            {savedSnapshots.length === 0 ? (
              <p className="p-3 text-xs font-sans text-[#5A5A5A]">
                Snapshots save automatically once swarm warm-up completes.
              </p>
            ) : (
              savedSnapshots.slice(0, 12).map((snap) => (
                <div
                  key={snap.id}
                  className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-[#FFFFFF]"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-sans font-semibold text-[#121212] truncate">
                      {snap.countryName} · {snap.accuracyPct.toFixed(0)}% Accuracy ({snap.totalGuesses}{' '}
                      checks, {snap.horizonRangeSec})
                    </p>
                    <p className="text-[11px] font-sans text-[#5A5A5A] truncate">
                      Expected: {snap.expectedWindowDate} ({snap.expectedTimeRange}) · RVOL{' '}
                      {snap.rvolLatest.toFixed(2)}x · Saved{' '}
                      {new Date(snap.savedAtMs).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onRestoreSnapshot(snap);
                        setDownloadIsError(false);
                        setDownloadStatus(
                          `Restored ${snap.countryName} snapshot (v${snap.version}, ${snap.accuracyPct.toFixed(
                            0
                          )}% accuracy).`
                        );
                      }}
                      className="inline-flex items-center gap-1 border border-[#D4D4D4] px-2 py-1 text-[11px] font-sans font-medium text-[#121212] hover:bg-[#FAF9F6] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadSnapshotJsonFile(snap);
                        setDownloadIsError(false);
                        setDownloadStatus(
                          `Saved ${snap.countryName} ML snapshot locally as JSON.`
                        );
                      }}
                      className="inline-flex items-center gap-1 bg-[#121212] text-[#FFFFFF] px-2 py-1 text-[11px] font-sans font-medium hover:bg-[#2E2E2E] cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Save Local</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Discreet App Downloads inside Settings */}
        <div className="mt-6 pt-4 border-t border-[#E5E5E5]">
          <p className="text-[11px] uppercase tracking-[0.14em] text-[#5A5A5A] font-sans">
            Desktop &amp; Mobile Apps
          </p>
          <p className="mt-1 text-xs text-[#5A5A5A] font-sans leading-relaxed">
            Install Next Moves as an Electron desktop app on PC/Mac/Linux or add it to your phone.
          </p>

          <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-[#FAF9F6] border border-[#E5E5E5] p-3.5 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#121212] font-sans">
                  <Laptop className="w-4 h-4" />
                  <span>PC Desktop (Electron)</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#5A5A5A] font-sans">
                  Standalone desktop shell with launchers for Windows, macOS, and Linux.
                </p>
              </div>
              <button
                type="button"
                disabled={isDownloadingZip}
                onClick={() => {
                  void handleElectronDownload();
                }}
                className="mt-3 w-full inline-flex items-center justify-center gap-1.5 bg-[#121212] text-[#FFFFFF] px-3 py-2 text-xs font-sans font-medium hover:bg-[#2E2E2E] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {isDownloadingZip ? 'Verifying .zip…' : 'Download PC App (.zip)'}
                </span>
              </button>
            </div>

            <div className="bg-[#FAF9F6] border border-[#E5E5E5] p-3.5 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#121212] font-sans">
                  <Smartphone className="w-4 h-4" />
                  <span>Mobile App (iOS &amp; Android)</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#5A5A5A] font-sans">
                  {isInstalled
                    ? 'Running in standalone mobile mode.'
                    : 'Pin to your home screen or save the mobile companion file.'}
                </p>
              </div>
              <div className="mt-3 flex flex-col gap-1.5">
                {!isInstalled && (
                  <button
                    type="button"
                    onClick={handleMobileAction}
                    className="w-full inline-flex items-center justify-center gap-1.5 bg-[#FFFFFF] border border-[#121212] text-[#121212] px-3 py-1.5 text-xs font-sans font-medium hover:bg-[#F5F4F0] transition-colors cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>{isInstallable ? 'Install App Now' : 'Mobile Home-Screen Guide'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleMobileHtmlDownload}
                  className="w-full inline-flex items-center justify-center gap-1.5 bg-[#121212] text-[#FFFFFF] px-3 py-1.5 text-xs font-sans font-medium hover:bg-[#2E2E2E] transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Mobile (.html)</span>
                </button>
              </div>
            </div>
          </div>

          {showMobileGuide && (
            <div className="mt-3 bg-[#FAF9F6] border border-[#E5E5E5] p-3 text-xs leading-relaxed text-[#5A5A5A] font-sans">
              {isIOS ? (
                <p>
                  <strong className="text-[#121212]">iPhone / iPad:</strong> Tap{' '}
                  <strong>Share</strong> in Safari and choose <strong>Add to Home Screen</strong>.
                </p>
              ) : (
                <p>
                  <strong className="text-[#121212]">Android / iOS:</strong> In Chrome or Edge tap{' '}
                  <strong>Install app</strong> (or <strong>Add to Home screen</strong>); on iPhone
                  Safari tap <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong>.
                </p>
              )}
            </div>
          )}

          {downloadStatus && (
            <p
              role={downloadIsError ? 'alert' : 'status'}
              className={`mt-3 flex items-start gap-2 text-xs font-sans border px-3 py-2 ${
                downloadIsError
                  ? 'text-[#991B1B] bg-[#FEF2F2] border-[#FECACA]'
                  : 'text-[#121212] bg-[#FAF9F6] border-[#E5E5E5]'
              }`}
            >
              {downloadIsError ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#16A34A]" />
              )}
              <span>{downloadStatus}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
