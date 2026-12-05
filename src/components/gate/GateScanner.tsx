import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { User, IssuedTicket, CheckInResult } from '../../types';
import { storageService } from '../../services/storageService';
import { soundEffects } from '../../services/soundEffects';
import jsQR from 'jsqr';
import {
  MultiFormatReader,
  BarcodeFormat,
  DecodeHintType,
  BinaryBitmap,
  HybridBinarizer,
  RGBLuminanceSource,
} from '@zxing/library';
import * as XLSX from 'xlsx';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  AlertOctagon,
  AlertTriangle,
  Upload,
  ShieldAlert,
  Volume2,
  RefreshCw,
  Search,
  FileSpreadsheet,
  ClipboardCheck,
  Clock,
  ScanBarcode,
  Flashlight,
  CloudCheck,
  CloudAlert,
} from 'lucide-react';

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

interface GateScannerProps {
  currentUser: User;
  tickets: IssuedTicket[];
  initialTicketToScan?: IssuedTicket | null;
  onClearInitialTicket?: () => void;
  onOpenSupervisorHelpdesk: () => void;
}

function createNativeBarcodeDetector(): BarcodeDetectorLike | null {
  try {
    const DetectorCtor = (window as unknown as {
      BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
    }).BarcodeDetector;
    if (!DetectorCtor) return null;
    return new DetectorCtor({
      formats: [
        'qr_code',
        'code_128',
        'code_39',
        'ean_13',
        'ean_8',
        'upc_a',
        'upc_e',
        'itf',
        'codabar',
        'pdf417',
        'aztec',
        'data_matrix',
      ],
    });
  } catch {
    return null;
  }
}

function createZxingReader(): MultiFormatReader {
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.QR_CODE,
    BarcodeFormat.CODE_128,
    BarcodeFormat.CODE_39,
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.ITF,
    BarcodeFormat.CODABAR,
    BarcodeFormat.DATA_MATRIX,
    BarcodeFormat.PDF_417,
  ]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  return reader;
}

function decodeImageDataWithZxing(reader: MultiFormatReader, imageData: ImageData): string | null {
  try {
    const { data, width, height } = imageData;
    const luminances = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; i < data.length; i += 4, j++) {
      // Standard luminance conversion for sharp barcode binarization
      luminances[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    }
    const source = new RGBLuminanceSource(luminances, width, height);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    const result = reader.decode(bitmap);
    return result?.getText() || null;
  } catch {
    return null;
  }
}

export const GateScanner: React.FC<GateScannerProps> = ({
  currentUser,
  tickets,
  initialTicketToScan,
  onClearInitialTicket,
  onOpenSupervisorHelpdesk,
}) => {
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraLoading, setCameraLoading] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchOn, setTorchOn] = useState<boolean>(false);
  const [manualTokenInput, setManualTokenInput] = useState<string>('');
  const [lastCapturedCode, setLastCapturedCode] = useState<string>('');
  const [isCooldown, setIsCooldown] = useState<boolean>(false);
  const [recentCheckedInId, setRecentCheckedInId] = useState<string | null>(null);

  // Live Daftar Hadir filters
  const [attendanceFilter, setAttendanceFilter] = useState<'all' | 'checked-in' | 'not-yet'>('all');
  const [attendanceSearch, setAttendanceSearch] = useState<string>('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Last scan result state
  const [scanResult, setScanResult] = useState<{
    result: CheckInResult;
    ticket?: IssuedTicket;
    message: string;
    checkedInAt?: string;
    checkedInBy?: string;
    latencyMs: number;
    scannedToken?: string;
    scannedTimeLabel?: string;
    syncState?: 'saving' | 'saved' | 'error';
  } | null>(null);

  // Session Statistics
  const [sessionStats, setSessionStats] = useState({
    totalScanned: 0,
    validPassed: 0,
    rejectedDouble: 0,
    rejectedInvalid: 0,
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const cameraActiveRef = useRef<boolean>(false);
  const isDecodingRef = useRef<boolean>(false);
  const lastFrameDecodeAtRef = useRef<number>(0);
  const cooldownUntilRef = useRef<number>(0);
  const isCooldownRef = useRef<boolean>(false);
  const lastDecodedCodeRef = useRef<string>('');
  const lastDecodedAtRef = useRef<number>(0);
  const frameCounterRef = useRef<number>(0);
  const barcodeDetectorRef = useRef<BarcodeDetectorLike | null>(null);
  const zxingReaderRef = useRef<MultiFormatReader | null>(null);
  const currentUserRef = useRef<User>(currentUser);
  const autoStartAttemptedRef = useRef<boolean>(false);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  // Execute Core Validation with Audio Feedback, Auto-Code Capture & Firestore Attendance Recording
  const executeValidation = useCallback((rawToken: string, sourceLabel?: string) => {
    const cleanToken = rawToken.trim().replace(/[\r\n]+/g, '');
    if (!cleanToken) return;

    setLastCapturedCode(cleanToken);
    setManualTokenInput(cleanToken);

    const activeUser = currentUserRef.current;
    const res = storageService.validateGateQR(
      cleanToken,
      activeUser,
      sourceLabel || `Scanner Daftar Hadir - ${activeUser.name}`
    );

    const scannedTimeLabel = new Date().toLocaleTimeString('id-ID');
    const displayCode = res.ticket?.ticketNumber || cleanToken;
    setLastCapturedCode(displayCode);

    setScanResult({
      result: res.result,
      ticket: res.ticket,
      message: res.message,
      checkedInAt: res.checkedInAt,
      checkedInBy: res.checkedInBy,
      latencyMs: res.latencyMs,
      scannedToken: cleanToken,
      scannedTimeLabel,
      syncState: res.result === 'success' ? 'saving' : undefined,
    });

    if (res.result === 'success' && res.ticket) {
      setRecentCheckedInId(res.ticket.id);
      if (res.syncPromise) {
        void res.syncPromise.then((ok) => {
          setScanResult((prev) =>
            prev && prev.scannedToken === cleanToken
              ? { ...prev, syncState: ok ? 'saved' : 'error' }
              : prev
          );
        });
      }
    }

    // Clear auto-filled code box cleanly after 1.6s so USB scanner / next camera scan is always ready
    window.setTimeout(() => {
      setManualTokenInput((prev) => (prev === cleanToken ? '' : prev));
    }, 1600);

    // Update session stats
    setSessionStats((prev) => ({
      totalScanned: prev.totalScanned + 1,
      validPassed: res.result === 'success' ? prev.validPassed + 1 : prev.validPassed,
      rejectedDouble: res.result === 'duplicate_scan' ? prev.rejectedDouble + 1 : prev.rejectedDouble,
      rejectedInvalid: res.result === 'invalid_token' ? prev.rejectedInvalid + 1 : prev.rejectedInvalid,
    }));

    // Trigger immediate auditory cues
    if (res.result === 'success') {
      soundEffects.playSuccess();
    } else if (res.result === 'duplicate_scan') {
      soundEffects.playWarningDuplicate();
    } else {
      soundEffects.playErrorInvalid();
    }
  }, []);

  // Auto-scan initial ticket if passed from "E-Ticket" tab
  useEffect(() => {
    if (initialTicketToScan) {
      executeValidation(initialTicketToScan.qrToken, 'Catat Hadir Langsung E-Ticket');
      if (onClearInitialTicket) onClearInitialTicket();
    }
  }, [initialTicketToScan, onClearInitialTicket, executeValidation]);

  // Stop Camera safely
  const stopCamera = useCallback(() => {
    cameraActiveRef.current = false;
    isDecodingRef.current = false;
    isCooldownRef.current = false;
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraLoading(false);
    setTorchSupported(false);
    setTorchOn(false);
    setIsCooldown(false);
  }, []);

  // Continuous camera scanning loop using refs (zero stale closures, universal 2D QR + 1D Barcode)
  const runScanFrame = useCallback(() => {
    if (!cameraActiveRef.current) return;

    animationFrameRef.current = requestAnimationFrame(runScanFrame);

    const now = Date.now();
    if (now < cooldownUntilRef.current) {
      return;
    }
    if (isCooldownRef.current) {
      isCooldownRef.current = false;
      setIsCooldown(false);
    }

    // Throttle decoding to ~8 FPS (every 125ms) for snappy detection & cool device temperature
    if (isDecodingRef.current || now - lastFrameDecodeAtRef.current < 125) {
      return;
    }

    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return;
    }

    lastFrameDecodeAtRef.current = now;
    isDecodingRef.current = true;
    frameCounterRef.current += 1;

    const decodeCurrentFrame = async () => {
      try {
        let detectedValue: string | null = null;

        // 1. Native BarcodeDetector (hardware-accelerated QR + 1D barcodes on Chrome/Android/Edge)
        if (barcodeDetectorRef.current) {
          try {
            const found = await barcodeDetectorRef.current.detect(video);
            if (found && found.length > 0 && found[0].rawValue) {
              detectedValue = found[0].rawValue;
            }
          } catch {
            // Fall through to canvas decoders
          }
        }

        // 2. Canvas-based jsQR + ZXing MultiFormatReader (works on ALL browsers: iOS Safari, Firefox, Desktop)
        if (!detectedValue) {
          const maxDim = 960;
          const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
          const targetW = Math.max(1, Math.round(video.videoWidth * scale));
          const targetH = Math.max(1, Math.round(video.videoHeight * scale));

          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, targetW, targetH);
            const imageData = ctx.getImageData(0, 0, targetW, targetH);

            // Fast QR check
            const qr = jsQR(imageData.data, imageData.width, imageData.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (qr && qr.data) {
              detectedValue = qr.data;
            } else if (frameCounterRef.current % 2 === 0) {
              // Universal 1D Barcode + QR fallback via ZXing (Code128, Code39, EAN, UPC, etc.)
              if (!zxingReaderRef.current) {
                zxingReaderRef.current = createZxingReader();
              }
              detectedValue = decodeImageDataWithZxing(zxingReaderRef.current, imageData);
            }
          }
        }

        if (detectedValue && cameraActiveRef.current) {
          const trimmed = detectedValue.trim();
          const currentNow = Date.now();
          // Ignore holding the exact same ticket in front of camera for 3.5 seconds
          const isSameCodeRecently =
            trimmed.toLowerCase() === lastDecodedCodeRef.current.toLowerCase() &&
            currentNow - lastDecodedAtRef.current < 3500;

          if (!isSameCodeRecently) {
            lastDecodedCodeRef.current = trimmed;
            lastDecodedAtRef.current = currentNow;
            cooldownUntilRef.current = currentNow + 1600;
            isCooldownRef.current = true;
            setIsCooldown(true);
            executeValidation(trimmed, 'Kamera Scanner Daftar Hadir');
          }
        }
      } finally {
        isDecodingRef.current = false;
      }
    };

    void decodeCurrentFrame();
  }, [executeValidation]);

  // Start Camera with automatic fallback for desktop webcams & mobile rear/front lenses
  const startCamera = useCallback(
    async (preferredFacing: 'environment' | 'user' = facingMode) => {
      stopCamera();
      setCameraError(null);
      setCameraLoading(true);

      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError(
            'Browser ini tidak mendukung akses kamera langsung. Gunakan scanner barcode USB, ketik ID Tiket, atau unggah foto QR.'
          );
          setCameraLoading(false);
          return;
        }

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: preferredFacing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        if (!barcodeDetectorRef.current) {
          barcodeDetectorRef.current = createNativeBarcodeDetector();
        }
        if (!zxingReaderRef.current) {
          zxingReaderRef.current = createZxingReader();
        }

        // Check flashlight / torch capability on rear camera
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps.torch));
        } else {
          setTorchSupported(false);
        }

        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach((t) => t.stop());
          setCameraLoading(false);
          return;
        }

        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        video.muted = true;
        await video.play();

        cameraActiveRef.current = true;
        setFacingMode(preferredFacing);
        setCameraActive(true);
        setCameraLoading(false);
        animationFrameRef.current = requestAnimationFrame(runScanFrame);
      } catch (err: unknown) {
        const errName = (err as { name?: string })?.name || '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraError(
            'Izin kamera belum diberikan. Klik "Aktifkan Kamera" lalu pilih Izinkan (Allow) di browser Anda.'
          );
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setCameraError(
            'Perangkat kamera tidak terdeteksi. Gunakan scanner barcode USB, ketik ID Tiket, atau unggah foto QR.'
          );
        } else {
          setCameraError('Kamera tidak dapat dibuka otomatis. Klik tombol "Aktifkan Kamera Pemindai" di atas.');
        }
        stopCamera();
      }
    },
    [facingMode, runScanFrame, stopCamera]
  );

  // Auto-open camera immediately when entering Daftar Hadir scanner tab so it is ready to scan right away
  useEffect(() => {
    if (!autoStartAttemptedRef.current) {
      autoStartAttemptedRef.current = true;
      void startCamera('environment');
    }
    return () => {
      stopCamera();
    };
  }, [startCamera, stopCamera]);

  const handleToggleCameraFacing = () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    void startCamera(nextFacing);
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const nextState = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextState } as MediaTrackConstraintSet],
      });
      setTorchOn(nextState);
    } catch {
      setTorchSupported(false);
    }
  };

  // Image Upload Scanner fallback (supports QR + 1D Barcode in high-res photos & E-Ticket PNGs)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = async () => {
        let foundCode: string | null = null;

        if (!barcodeDetectorRef.current) {
          barcodeDetectorRef.current = createNativeBarcodeDetector();
        }
        if (barcodeDetectorRef.current) {
          try {
            const detected = await barcodeDetectorRef.current.detect(img);
            if (detected.length > 0 && detected[0].rawValue) {
              foundCode = detected[0].rawValue;
            }
          } catch {
            // fallback below
          }
        }

        if (!foundCode) {
          if (!zxingReaderRef.current) {
            zxingReaderRef.current = createZxingReader();
          }
          const tryDecodeAtMaxDim = (maxDim: number | null): string | null => {
            const scale = maxDim ? Math.min(1, maxDim / Math.max(img.width, img.height)) : 1;
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return null;
            ctx.drawImage(img, 0, 0, w, h);
            const imageData = ctx.getImageData(0, 0, w, h);
            const qr = jsQR(imageData.data, imageData.width, imageData.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (qr?.data) return qr.data;
            return decodeImageDataWithZxing(zxingReaderRef.current!, imageData);
          };

          foundCode = tryDecodeAtMaxDim(1200) || tryDecodeAtMaxDim(null) || tryDecodeAtMaxDim(640);
        }

        if (foundCode) {
          executeValidation(foundCode, 'Scan Foto / Screenshot QR');
        } else {
          soundEffects.playErrorInvalid();
          setScanResult({
            result: 'invalid_token',
            message:
              'QR Code / Barcode tidak ditemukan pada gambar yang diunggah. Pastikan kode terlihat jelas dan tidak buram.',
            latencyMs: 0,
            scannedTimeLabel: new Date().toLocaleTimeString('id-ID'),
          });
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Manual / Hardware USB Barcode Scanner submit handler
  const handleManualSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = manualTokenInput.trim();
    if (!cleaned) return;
    executeValidation(cleaned, 'Barcode Scanner / Input Kode Tiket');
    setManualTokenInput('');
    manualInputRef.current?.focus();
  };

  // Attendance List computed metrics
  const checkedInTickets = useMemo(
    () =>
      tickets
        .filter((t) => t.status === 'checked-in')
        .sort((a, b) => new Date(b.checkedInAt || 0).getTime() - new Date(a.checkedInAt || 0).getTime()),
    [tickets]
  );

  const notYetTickets = useMemo(
    () => tickets.filter((t) => t.status !== 'checked-in'),
    [tickets]
  );

  const attendancePercentage =
    tickets.length > 0 ? Math.round((checkedInTickets.length / tickets.length) * 100) : 0;

  const displayedAttendanceList = useMemo(() => {
    const base =
      attendanceFilter === 'checked-in'
        ? checkedInTickets
        : attendanceFilter === 'not-yet'
        ? notYetTickets
        : [...checkedInTickets, ...notYetTickets];

    const q = attendanceSearch.trim().toLowerCase();
    if (!q) return base;

    return base.filter(
      (t) =>
        t.attendeeName.toLowerCase().includes(q) ||
        t.ticketNumber.toLowerCase().includes(q) ||
        (t.attendeeOrigin && t.attendeeOrigin.toLowerCase().includes(q)) ||
        (t.packageName && t.packageName.toLowerCase().includes(q)) ||
        (t.attendeePhone && t.attendeePhone.toLowerCase().includes(q))
    );
  }, [attendanceFilter, attendanceSearch, checkedInTickets, notYetTickets]);

  const handleExportAttendanceExcel = () => {
    if (displayedAttendanceList.length === 0) return;

    const rows = displayedAttendanceList.map((t, idx) => {
      const isPresent = t.status === 'checked-in';
      const checkInTimeText =
        isPresent && t.checkedInAt
          ? new Date(t.checkedInAt).toLocaleString('id-ID', {
              dateStyle: 'short',
              timeStyle: 'medium',
            }) + ' WIB'
          : '-';

      const packageText = t.packageName
        ? `Paket ${t.packageName} (${t.packageMemberIndex || 1}/${t.packageTotalMembers || 1})`
        : t.ticketTypeName || '-';

      return {
        No: idx + 1,
        'ID Tiket': t.ticketNumber || '-',
        'Nama Lengkap Peserta': t.attendeeName || '-',
        'Asal / Lembaga': t.attendeeOrigin || t.attendeeNik || '-',
        'No. HP / WhatsApp': t.attendeePhone || '-',
        'Paket / Kategori': packageText,
        'Status Daftar Hadir': isPresent ? 'HADIR' : 'BELUM HADIR',
        'Waktu Hadir (WIB)': checkInTimeText,
        'Petugas Gate': isPresent ? t.checkedInBy || '-' : '-',
        'Pintu / Gate': isPresent ? t.gateName || 'Gate Utama' : '-',
        'Metode Absen': isPresent
          ? t.checkInMethod === 'manual_supervisor'
            ? 'Manual Supervisor'
            : 'Scan Barcode / QR'
          : '-',
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    worksheet['!cols'] = [
      { wch: 5 },
      { wch: 12 },
      { wch: 28 },
      { wch: 24 },
      { wch: 18 },
      { wch: 22 },
      { wch: 18 },
      { wch: 24 },
      { wch: 22 },
      { wch: 20 },
      { wch: 20 },
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Daftar Hadir');

    const dateStamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `Daftar_Hadir_Alas_Cerita_${dateStamp}.xlsx`);

    setExportNotice(`Berhasil mengunduh Daftar Hadir (${displayedAttendanceList.length} peserta) dalam format Excel.`);
    window.setTimeout(() => setExportNotice(null), 4000);
  };

  return (
    <div className="space-y-8 pb-16">
      {/* Header & Gate Location info */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-emerald-400">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>SCAN KAMERA BARCODE / QR &middot; REKAP KEHADIRAN OTOMATIS</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight mt-1">
            Pemindai Barcode Daftar Hadir
          </h1>
          <p className="text-xs sm:text-sm text-stone-400 mt-1">
            Posko: <strong className="text-stone-200">{currentUser.staffGate || 'Gate Utama'}</strong> &middot; Petugas:{' '}
            <strong className="text-stone-200">{currentUser.name}</strong>
          </p>
        </div>

        {/* Supervisor Helpdesk Shortcut */}
        <button
          type="button"
          onClick={onOpenSupervisorHelpdesk}
          className="px-4 py-2 bg-pink-500/15 hover:bg-pink-500/25 text-pink-200 border border-pink-500/40 text-xs font-semibold rounded-xl transition-colors flex items-center gap-2 cursor-pointer shrink-0"
        >
          <ShieldAlert className="w-4 h-4 text-pink-400" />
          <span>Kendala Lapangan? Buka Helpdesk &rarr;</span>
        </button>
      </div>

      {/* Main Grid: Live Camera & Scanner + Big Result Display */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Live Camera & Barcode Input (lg:col-span-7) */}
        <div className="lg:col-span-7 space-y-4">
          <div className="relative aspect-video sm:aspect-4/3 w-full bg-[#150914] rounded-2xl border border-pink-500/25 overflow-hidden flex flex-col items-center justify-center">
            {/* Live Video Feed: keep mounted & visible in layout (never display:none) so mobile & desktop browsers stream reliably */}
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                cameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* Viewfinder Overlay when Camera is Active */}
            {cameraActive && (
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                <div className="relative w-56 h-56 sm:w-64 sm:h-64 border-2 border-emerald-400/85 rounded-2xl shadow-[0_0_0_9999px_rgba(15,23,42,0.52)]">
                  <div className="absolute -top-1 -left-1 w-6 h-6 border-t-4 border-l-4 border-emerald-400" />
                  <div className="absolute -top-1 -right-1 w-6 h-6 border-t-4 border-r-4 border-emerald-400" />
                  <div className="absolute -bottom-1 -left-1 w-6 h-6 border-b-4 border-l-4 border-emerald-400" />
                  <div className="absolute -bottom-1 -right-1 w-6 h-6 border-b-4 border-r-4 border-emerald-400" />
                  <div className="w-full h-0.5 bg-emerald-400 shadow-[0_0_10px_#34d399] animate-bounce mt-28" />
                </div>
              </div>
            )}

            {/* Top auto-captured code overlay inside camera viewport */}
            {cameraActive && lastCapturedCode && (
              <div className="absolute top-3 left-3 right-3 flex justify-center pointer-events-none">
                <div className="px-3.5 py-1.5 bg-[#150914]/90 backdrop-blur-md border border-emerald-400/60 rounded-xl text-xs font-mono text-emerald-300 shadow-lg max-w-full truncate">
                  Kode Terbaca: <strong className="text-white">{lastCapturedCode}</strong>
                </div>
              </div>
            )}

            {/* Camera Idle / Permission State */}
            {!cameraActive && (
              <div className="relative z-10 p-6 sm:p-8 text-center space-y-4 max-w-sm">
                <div className="w-16 h-16 rounded-2xl bg-[#221221] border border-pink-500/30 flex items-center justify-center text-pink-300 mx-auto">
                  <Camera className="w-8 h-8" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {cameraLoading ? 'Menghubungkan ke Kamera...' : 'Kamera Pemindai Siap Digunakan'}
                  </h3>
                  <p className="text-xs text-stone-400 mt-1">
                    Arahkan kamera ke QR Code atau Barcode tiket peserta. Kode otomatis terbaca dan langsung terekap di Daftar Hadir.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  disabled={cameraLoading}
                  className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-black rounded-xl transition-all shadow-lg shadow-emerald-600/30 inline-flex items-center gap-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>{cameraLoading ? 'Membuka Kamera...' : 'Aktifkan Kamera Pemindai'}</span>
                </button>

                {cameraError && (
                  <p className="text-xs text-rose-300 bg-rose-950/70 p-2.5 rounded-xl border border-rose-800/80 leading-relaxed">
                    {cameraError}
                  </p>
                )}
              </div>
            )}

            {/* In-camera control bar */}
            {cameraActive && (
              <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 bg-[#150914]/90 backdrop-blur-md p-2.5 px-3.5 rounded-xl border border-pink-500/30">
                <div className="flex items-center gap-2 text-xs font-mono">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isCooldown ? 'bg-pink-400' : 'bg-emerald-400 animate-pulse'
                    }`}
                  />
                  <span className={isCooldown ? 'text-pink-300' : 'text-emerald-300'}>
                    {isCooldown ? 'KODE TERCATAT · SIAP SCAN BERIKUTNYA' : 'KAMERA AKTIF · ARAHKAN KE BARCODE / QR'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={() => void handleToggleTorch()}
                      className={`px-2.5 py-1.5 border text-xs font-semibold rounded-lg transition-colors flex items-center gap-1 cursor-pointer ${
                        torchOn
                          ? 'bg-emerald-600 text-white border-emerald-400'
                          : 'bg-[#251323] hover:bg-[#341a32] text-pink-200 border-pink-500/30'
                      }`}
                      title="Nyalakan / matikan lampu flash kamera"
                    >
                      <Flashlight className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{torchOn ? 'Flash On' : 'Flash'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleToggleCameraFacing}
                    className="px-2.5 py-1.5 bg-[#251323] hover:bg-[#341a32] text-pink-200 border border-pink-500/30 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                    title="Ganti antara kamera belakang dan depan"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-emerald-300" />
                    <span className="hidden sm:inline">Ganti Kamera</span>
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <CameraOff className="w-3.5 h-3.5" />
                    <span>Matikan</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Auto-Captured Code Box, Hardware USB Barcode Scanner & Photo QR Fallback */}
          <div className="p-4 bg-[#221221] border border-pink-500/25 rounded-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-stone-200 flex items-center gap-2">
                <ScanBarcode className="w-4 h-4 text-emerald-400" />
                <span>Kode Terbaca Otomatis / Scanner USB / ID Tiket</span>
              </span>
              {lastCapturedCode ? (
                <span className="text-[11px] font-mono text-emerald-300 truncate max-w-[240px]">
                  Terakhir: <strong className="text-white">{lastCapturedCode}</strong>
                </span>
              ) : (
                <span className="text-[11px] font-mono text-pink-300/80">
                  QR Code &amp; Barcode 1D Aktif
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <form onSubmit={handleManualSubmit} className="flex-1 flex gap-2">
                <input
                  ref={manualInputRef}
                  type="text"
                  value={manualTokenInput}
                  onChange={(e) => setManualTokenInput(e.target.value)}
                  placeholder="Otomatis terisi saat scan kamera, atau scan USB / ketik TCK-XXXX..."
                  autoComplete="off"
                  className="w-full px-3.5 py-2.5 text-xs bg-[#170a16] border border-pink-500/30 rounded-xl text-white font-mono placeholder-stone-500 focus:outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-xl shrink-0 cursor-pointer transition-colors shadow-md shadow-emerald-600/25"
                >
                  Catat Hadir
                </button>
              </form>

              <label className="px-3.5 py-2.5 bg-[#170a16] border border-pink-500/30 hover:border-pink-400 rounded-xl text-xs font-semibold text-pink-200 flex items-center justify-center gap-2 cursor-pointer transition-colors shrink-0">
                <Upload className="w-3.5 h-3.5 text-emerald-400" />
                <span>Scan Foto QR</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Right Column: High-Visibility Status Screen (lg:col-span-5) */}
        <div className="lg:col-span-5 space-y-4">
          {scanResult ? (
            <div
              className={`p-6 sm:p-7 rounded-2xl border transition-all text-center space-y-4 ${
                scanResult.result === 'success'
                  ? 'bg-emerald-950/80 border-emerald-500/80 text-emerald-100 shadow-2xl shadow-emerald-950/50'
                  : scanResult.result === 'duplicate_scan'
                  ? 'bg-rose-950/90 border-rose-500/90 text-rose-100 shadow-2xl shadow-rose-950/50'
                  : 'bg-pink-950/80 border-pink-500/80 text-pink-100'
              }`}
            >
              <div className="mx-auto flex items-center justify-center">
                {scanResult.result === 'success' ? (
                  <div className="w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center text-emerald-400">
                    <CheckCircle2 className="w-12 h-12" />
                  </div>
                ) : scanResult.result === 'duplicate_scan' ? (
                  <div className="w-20 h-20 rounded-full bg-rose-500/20 border-2 border-rose-400 flex items-center justify-center text-rose-400 animate-pulse">
                    <AlertOctagon className="w-12 h-12" />
                  </div>
                ) : (
                  <div className="w-20 h-20 rounded-full bg-pink-500/20 border-2 border-pink-400 flex items-center justify-center text-pink-400">
                    <AlertTriangle className="w-12 h-12" />
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <span className="text-xs font-mono tracking-widest uppercase opacity-80 block">
                  {scanResult.result === 'success'
                    ? 'TEREKAP DI DAFTAR HADIR'
                    : scanResult.result === 'duplicate_scan'
                    ? 'PERINGATAN: SUDAH HADIR / SCAN GANDA'
                    : 'AKSES DITOLAK'}
                </span>
                <h2 className="text-2xl font-black tracking-tight">
                  {scanResult.result === 'success'
                    ? 'HADIR · SILAKAN MASUK'
                    : scanResult.result === 'duplicate_scan'
                    ? 'TIKET SUDAH DIPAKAI!'
                    : 'TIKET TIDAK VALID'}
                </h2>
                {scanResult.result === 'success' && scanResult.syncState && (
                  <div className="pt-1 flex justify-center">
                    {scanResult.syncState === 'saved' ? (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold text-emerald-300 bg-emerald-950/90 border border-emerald-500/50 px-2.5 py-0.5 rounded-lg">
                        <CloudCheck className="w-3.5 h-3.5" />
                        <span>Tersimpan Permanen di Database</span>
                      </span>
                    ) : scanResult.syncState === 'error' ? (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold text-amber-200 bg-amber-950/90 border border-amber-500/50 px-2.5 py-0.5 rounded-lg">
                        <CloudAlert className="w-3.5 h-3.5" />
                        <span>Gagal sinkron ke server — periksa koneksi</span>
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono text-emerald-300/80">
                        Menyimpan ke database...
                      </span>
                    )}
                  </div>
                )}
                {!scanResult.ticket && (
                  <p className="text-xs text-pink-200/90 pt-1">{scanResult.message}</p>
                )}
              </div>

              {scanResult.ticket && (
                <div className="p-4 bg-[#150914]/80 rounded-xl border border-white/10 text-xs text-left space-y-2 font-mono">
                  <div className="flex justify-between items-center gap-2 text-stone-400">
                    <span>Nama Peserta:</span>
                    <span className="text-white font-sans font-bold text-sm text-right">
                      {scanResult.ticket.attendeeName}
                    </span>
                  </div>
                  {scanResult.ticket.packageName && (
                    <div className="flex justify-between items-center gap-2 text-emerald-300">
                      <span>Paket:</span>
                      <span className="font-bold text-[11px] bg-emerald-950/80 border border-emerald-500/50 px-2 py-0.5 rounded">
                        Paket {scanResult.ticket.packageName} ({scanResult.ticket.packageMemberIndex || 1}/{scanResult.ticket.packageTotalMembers || 1})
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between items-center gap-2 text-stone-400">
                    <span>ID Tiket:</span>
                    <span className="text-pink-300 font-bold">{scanResult.ticket.ticketNumber}</span>
                  </div>
                  <div className="flex justify-between items-center gap-2 text-stone-400">
                    <span>Asal / Lembaga:</span>
                    <span className="text-stone-200 font-semibold text-right">
                      {scanResult.ticket.attendeeOrigin || scanResult.ticket.attendeeNik || '-'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-2 text-stone-400">
                    <span>Jam Hadir:</span>
                    <span className="text-emerald-400 font-bold">
                      {scanResult.checkedInAt
                        ? `${new Date(scanResult.checkedInAt).toLocaleTimeString('id-ID')} WIB`
                        : '-'}
                    </span>
                  </div>
                </div>
              )}

              {scanResult.result === 'duplicate_scan' && (
                <div className="p-3 bg-rose-900/60 rounded-xl border border-rose-500/50 text-xs text-rose-200 text-left space-y-1">
                  <span className="font-bold flex items-center gap-1 text-white">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                    <span>Sudah Tercatat di Daftar Hadir:</span>
                  </span>
                  <p className="text-[11px] leading-relaxed">
                    Tiket ini sudah dipindai sebelumnya pada{' '}
                    <strong>{new Date(scanResult.checkedInAt || '').toLocaleTimeString('id-ID')} WIB</strong> oleh{' '}
                    <strong>{scanResult.checkedInBy || 'Petugas'}</strong>.
                  </p>
                </div>
              )}

              <div className="pt-2 flex items-center justify-between text-[11px] opacity-70 font-mono">
                <span>Latensi: {scanResult.latencyMs}ms</span>
                <span>Pukul: {scanResult.scannedTimeLabel || new Date().toLocaleTimeString('id-ID')} WIB</span>
              </div>
            </div>
          ) : (
            <div className="p-8 rounded-2xl bg-[#221221] border border-pink-500/25 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-[#170a16] border border-pink-500/25 text-pink-300 mx-auto flex items-center justify-center">
                <Volume2 className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Siap Memindai Tiket Peserta</h3>
                <p className="text-xs text-stone-400 mt-1 max-w-xs mx-auto">
                  Arahkan QR Code / Barcode tiket peserta ke kamera. Kode akan otomatis terbaca dan kehadiran langsung masuk ke rekap di bawah.
                </p>
              </div>
            </div>
          )}

          {/* Gate Session Metrics */}
          <div className="p-5 bg-[#221221] border border-pink-500/25 rounded-2xl space-y-3">
            <span className="text-xs font-bold uppercase tracking-wider text-stone-300 block">
              Ringkasan Scan Sesi Ini
            </span>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
              <div className="p-2.5 bg-[#170a16] rounded-xl border border-pink-500/20">
                <span className="text-xs text-stone-400 block">Total Scan</span>
                <span className="text-lg font-bold text-white font-mono tabular-nums">
                  {sessionStats.totalScanned}
                </span>
              </div>
              <div className="p-2.5 bg-[#170a16] rounded-xl border border-emerald-500/25">
                <span className="text-xs text-emerald-400 block">Hadir Sah</span>
                <span className="text-lg font-bold text-emerald-400 font-mono tabular-nums">
                  {sessionStats.validPassed}
                </span>
              </div>
              <div className="p-2.5 bg-[#170a16] rounded-xl border border-rose-500/25">
                <span className="text-xs text-rose-400 block">Scan Ganda</span>
                <span className="text-lg font-bold text-rose-400 font-mono tabular-nums">
                  {sessionStats.rejectedDouble}
                </span>
              </div>
              <div className="p-2.5 bg-[#170a16] rounded-xl border border-pink-500/25">
                <span className="text-xs text-pink-300 block">Tidak Valid</span>
                <span className="text-lg font-bold text-pink-300 font-mono tabular-nums">
                  {sessionStats.rejectedInvalid}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* LIVE DAFTAR HADIR PESERTA (REAL-TIME ATTENDANCE SHEET) */}
      <div className="space-y-4 pt-2 border-t border-pink-500/25">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-emerald-400" />
              <h2 className="text-lg sm:text-xl font-black text-white">
                Rekap Daftar Hadir Peserta (Realtime)
              </h2>
            </div>
            <p className="text-xs text-stone-400">
              Setiap barcode/QR yang dipindai kamera langsung tercatat di sini dan tersimpan otomatis di database.
            </p>
          </div>

          <button
            type="button"
            onClick={handleExportAttendanceExcel}
            disabled={displayedAttendanceList.length === 0}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black rounded-xl transition-all shadow-md shadow-emerald-600/25 inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>Download Daftar Hadir (.xlsx)</span>
          </button>
        </div>

        {exportNotice && (
          <div className="p-3 bg-emerald-950/80 border border-emerald-500/50 rounded-xl text-emerald-200 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{exportNotice}</span>
          </div>
        )}

        {/* Attendance Progress Bar */}
        <div className="p-4 bg-[#221221]/90 border border-pink-500/25 rounded-2xl space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span className="text-stone-200">
              Kehadiran:{' '}
              <strong className="text-emerald-300 text-sm tabular-nums">{checkedInTickets.length}</strong> /{' '}
              <strong className="text-white tabular-nums">{tickets.length}</strong> Peserta
            </span>
            <span className="text-emerald-300 font-bold tabular-nums">{attendancePercentage}% Hadir</span>
          </div>
          <div className="w-full h-2.5 bg-[#150914] rounded-full overflow-hidden border border-pink-500/20">
            <div
              className="h-full bg-gradient-to-r from-pink-500 to-emerald-400 transition-all duration-300"
              style={{ width: `${attendancePercentage}%` }}
            />
          </div>
        </div>

        {/* Filter Tabs & Search */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setAttendanceFilter('all')}
              className={`px-3.5 py-2 rounded-xl font-bold transition-colors cursor-pointer ${
                attendanceFilter === 'all'
                  ? 'bg-pink-500 text-white shadow-sm'
                  : 'bg-[#221221] text-stone-300 hover:text-white border border-pink-500/25'
              }`}
            >
              Semua ({tickets.length})
            </button>
            <button
              type="button"
              onClick={() => setAttendanceFilter('checked-in')}
              className={`px-3.5 py-2 rounded-xl font-bold transition-colors cursor-pointer ${
                attendanceFilter === 'checked-in'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-[#221221] text-stone-300 hover:text-white border border-pink-500/25'
              }`}
            >
              Sudah Hadir ({checkedInTickets.length})
            </button>
            <button
              type="button"
              onClick={() => setAttendanceFilter('not-yet')}
              className={`px-3.5 py-2 rounded-xl font-bold transition-colors cursor-pointer ${
                attendanceFilter === 'not-yet'
                  ? 'bg-pink-950 text-pink-200 border border-pink-400/60 shadow-sm'
                  : 'bg-[#221221] text-stone-300 hover:text-white border border-pink-500/25'
              }`}
            >
              Belum Hadir ({notYetTickets.length})
            </button>
          </div>

          <div className="relative w-full lg:w-80">
            <Search className="w-4 h-4 text-pink-400/60 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={attendanceSearch}
              onChange={(e) => setAttendanceSearch(e.target.value)}
              placeholder="Cari nama peserta, ID tiket, asal/lembaga..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#170a16] border border-pink-500/30 rounded-xl text-white placeholder-stone-500 focus:outline-none focus:border-emerald-400"
            />
          </div>
        </div>

        {/* Mobile Cards (< md) */}
        <div className="md:hidden space-y-2.5">
          {displayedAttendanceList.length === 0 ? (
            <div className="p-8 text-center bg-[#1e0e1d]/90 border border-pink-500/25 rounded-2xl text-stone-400 text-xs">
              Belum ada data peserta pada filter ini.
            </div>
          ) : (
            displayedAttendanceList.map((t, idx) => {
              const isPresent = t.status === 'checked-in';
              const isJustScanned = recentCheckedInId === t.id;
              return (
                <div
                  key={t.id}
                  className={`p-3.5 rounded-2xl border space-y-2 ${
                    isJustScanned
                      ? 'bg-emerald-950/45 border-emerald-400 ring-1 ring-emerald-400/50'
                      : isPresent
                      ? 'bg-emerald-950/25 border-emerald-500/40'
                      : 'bg-[#1e0e1d]/95 border-pink-500/25'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[11px] text-pink-300/60">#{idx + 1}</span>
                        <span className="font-mono font-bold text-pink-300 text-xs">{t.ticketNumber}</span>
                        {isJustScanned && (
                          <span className="text-[9px] font-mono font-black uppercase px-1.5 py-0.5 rounded bg-emerald-400 text-stone-950">
                            BARU HADIR
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-white truncate mt-0.5">{t.attendeeName}</p>
                      <p className="text-[11px] text-emerald-300/90 truncate">
                        {t.attendeeOrigin || t.attendeeNik || '-'} &middot; Paket {t.packageName || t.ticketTypeName}
                      </p>
                    </div>
                    {isPresent ? (
                      <span className="text-[10px] font-mono font-bold text-emerald-300 bg-emerald-950/90 border border-emerald-500/60 px-2 py-1 rounded-lg shrink-0 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>HADIR</span>
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono font-bold text-stone-300 bg-[#170a16] border border-pink-500/25 px-2 py-1 rounded-lg shrink-0 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-pink-400" />
                        <span>BELUM</span>
                      </span>
                    )}
                  </div>
                  {isPresent && t.checkedInAt && (
                    <div className="text-[11px] font-mono text-emerald-200/80 pt-1.5 border-t border-emerald-500/20 flex justify-between">
                      <span>Masuk: {new Date(t.checkedInAt).toLocaleTimeString('id-ID')} WIB</span>
                      <span>Oleh: {t.checkedInBy || 'Petugas'}</span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table (>= md) */}
        <div className="hidden md:block bg-[#1e0e1d]/90 border border-pink-500/25 rounded-3xl overflow-hidden shadow-lg">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#291327]/90 border-b border-pink-500/25 text-pink-200 font-mono uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">No</th>
                  <th className="px-4 py-3">ID Tiket</th>
                  <th className="px-4 py-3">Nama Peserta</th>
                  <th className="px-4 py-3">Asal / Lembaga</th>
                  <th className="px-4 py-3">Paket</th>
                  <th className="px-4 py-3">Status Hadir</th>
                  <th className="px-4 py-3">Waktu Hadir (WIB)</th>
                  <th className="px-4 py-3">Petugas / Metode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pink-900/30 font-sans">
                {displayedAttendanceList.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-10 text-center text-stone-400 text-xs">
                      Belum ada data peserta pada filter ini.
                    </td>
                  </tr>
                ) : (
                  displayedAttendanceList.map((t, idx) => {
                    const isPresent = t.status === 'checked-in';
                    const isJustScanned = recentCheckedInId === t.id;
                    return (
                      <tr
                        key={t.id}
                        className={
                          isJustScanned
                            ? 'bg-emerald-900/35 transition-colors'
                            : isPresent
                            ? 'bg-emerald-950/15 hover:bg-emerald-950/30 transition-colors'
                            : 'hover:bg-pink-950/20 transition-colors'
                        }
                      >
                        <td className="px-4 py-3 font-mono text-pink-300/60 tabular-nums">{idx + 1}</td>
                        <td className="px-4 py-3">
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-mono font-bold text-pink-300 bg-pink-950/40 border border-pink-500/30 px-2 py-0.5 rounded">
                              {t.ticketNumber}
                            </span>
                            {isJustScanned && (
                              <span className="text-[9px] font-mono font-black uppercase px-1.5 py-0.5 rounded bg-emerald-400 text-stone-950">
                                BARU
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-bold text-white whitespace-nowrap">{t.attendeeName}</td>
                        <td className="px-4 py-3 text-emerald-300 max-w-[200px] truncate">
                          {t.attendeeOrigin || t.attendeeNik || '-'}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-stone-200 whitespace-nowrap">
                          {t.packageName
                            ? `Paket ${t.packageName} (${t.packageMemberIndex || 1}/${t.packageTotalMembers || 1})`
                            : t.ticketTypeName}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {isPresent ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-emerald-300 bg-emerald-950/85 border border-emerald-500/60 px-2.5 py-0.5 rounded">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>HADIR</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-stone-300 bg-[#170a16] border border-pink-500/25 px-2.5 py-0.5 rounded">
                              <Clock className="w-3 h-3 text-pink-400" />
                              <span>BELUM HADIR</span>
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs whitespace-nowrap text-stone-200">
                          {isPresent && t.checkedInAt
                            ? `${new Date(t.checkedInAt).toLocaleString('id-ID', {
                                dateStyle: 'short',
                                timeStyle: 'medium',
                              })} WIB`
                            : '-'}
                        </td>
                        <td className="px-4 py-3 text-xs text-stone-300 whitespace-nowrap">
                          {isPresent ? (
                            <span>
                              {t.checkedInBy || 'Petugas'} &middot;{' '}
                              <span className="text-emerald-300 font-mono text-[10px]">
                                {t.checkInMethod === 'manual_supervisor' ? 'Manual' : 'Scan Barcode'}
                              </span>
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
