import React, { useState } from 'react';
import { IssuedTicket, Event, User } from '../../types';
import { storageService } from '../../services/storageService';
import { ETicketModal } from './ETicketModal';
import { CopyButton } from '../common/CopyButton';
import { Ticket, QrCode, Calendar, MapPin, CheckCircle2, Clock, Eye, Download, Trash2, AlertTriangle, X } from 'lucide-react';
import { downloadTicketAsPNG } from '../../utils/ticketDownloader';

interface MyTicketsViewProps {
  currentUser: User;
  tickets: IssuedTicket[];
  events: Event[];
  onOpenGateScannerWithTicket: (ticket: IssuedTicket) => void;
}

export const MyTicketsView: React.FC<MyTicketsViewProps> = ({
  currentUser,
  tickets,
  events,
  onOpenGateScannerWithTicket,
}) => {
  const [selectedTicket, setSelectedTicket] = useState<IssuedTicket | null>(null);
  const [confirmDeleteTicket, setConfirmDeleteTicket] = useState<IssuedTicket | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const handleConfirmDeleteTicket = async () => {
    if (!confirmDeleteTicket) return;
    setIsDeleting(true);
    try {
      const res = await storageService.deleteIssuedTicket(confirmDeleteTicket.id);
      setFeedbackMessage(res.message);
      setConfirmDeleteTicket(null);
      setTimeout(() => setFeedbackMessage(null), 4000);
    } finally {
      setIsDeleting(false);
    }
  };

  // Filter tickets for current user or show all if admin/staff
  const userTickets = tickets.filter(
    (t) =>
      currentUser.role !== 'customer' ||
      t.attendeeEmail.toLowerCase() === currentUser.email.toLowerCase() ||
      t.attendeeName.toLowerCase().includes(currentUser.name.toLowerCase().split(' ')[0])
  );

  return (
    <div className="space-y-8 pb-16">
      {feedbackMessage && (
        <div className="p-3.5 bg-gradient-to-r from-pink-950/90 to-emerald-950/90 border border-emerald-400/50 rounded-2xl text-emerald-200 text-xs flex items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{feedbackMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackMessage(null)}
            className="text-stone-300 hover:text-white p-1 cursor-pointer"
            aria-label="Tutup notifikasi"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {/* Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black bg-gradient-to-r from-pink-300 via-pink-200 to-emerald-300 bg-clip-text text-transparent tracking-tight">Tiket Saya &amp; E-Pass</h1>
          <p className="text-xs sm:text-sm text-stone-300 mt-1">
            Daftar lembar tiket resmi yang telah lunas. Tunjukkan QR Code pada layar ponsel atau bawa hasil cetak saat masuk gate.
          </p>
        </div>

        <div className="text-xs font-mono text-pink-200 bg-[#251323] border border-pink-500/30 px-3.5 py-1.5 rounded-xl shrink-0">
          Total: <span className="text-emerald-300 font-bold">{userTickets.length} Lembar Tiket</span>
        </div>
      </div>

      {userTickets.length === 0 ? (
        <div className="p-12 text-center bg-[#20101e]/60 rounded-2xl border border-pink-500/25 space-y-4">
          <Ticket className="w-12 h-12 text-pink-400/50 mx-auto" />
          <div className="space-y-1">
            <h3 className="text-base font-bold text-white">Belum Ada Tiket yang Dibeli</h3>
            <p className="text-xs text-stone-400 max-w-sm mx-auto">
              Anda belum memiliki tiket untuk akun ini. Silakan buka halaman pemesanan untuk memesan tiket.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {userTickets.map((ticket) => {
            const event = events.find((e) => e.id === ticket.eventId);
            const isCheckedIn = ticket.status === 'checked-in';

            return (
              <div
                key={ticket.id}
                className="bg-[#1e0e1d]/90 border border-pink-500/25 rounded-2xl overflow-hidden hover:border-emerald-400/50 transition-all flex flex-col justify-between shadow-md"
              >
                <div className="p-6 space-y-4">
                  {/* Top Bar on Card */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono text-pink-300 font-bold bg-[#170a16] px-2 py-0.5 rounded border border-pink-500/30">
                        {ticket.ticketNumber}
                      </span>
                      {ticket.packageName && (
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500 text-white">
                          Paket {ticket.packageName} ({ticket.packageMemberIndex || 1}/{ticket.packageTotalMembers || 1})
                        </span>
                      )}
                    </div>

                    {isCheckedIn ? (
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300 bg-emerald-950/80 border border-emerald-800/80 px-2.5 py-1 rounded-md shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>SUDAH CHECK-IN</span>
                      </span>
                    ) : ticket.verificationStatus === 'pending_verification' ? (
                      <span className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-200 bg-emerald-950/80 border border-emerald-500/60 px-2.5 py-1 rounded-md shrink-0">
                        <Clock className="w-3.5 h-3.5 text-emerald-400" />
                        <span>PROSES VERIFIKASI (1 × 24 JAM)</span>
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5 text-[11px] font-bold text-pink-300 bg-pink-950/80 border border-pink-600/60 px-2.5 py-1 rounded-md shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5 text-pink-400" />
                        <span>VALID (SIAP SCAN)</span>
                      </span>
                    )}
                  </div>

                  {/* Event & Attendee Info */}
                  <div className="space-y-2 min-w-0">
                    <h3 className="text-lg font-bold text-white break-words">
                      {event?.title || 'Event Acara'}
                    </h3>

                    <div className="p-3 bg-[#170a16] rounded-xl border border-pink-500/20 space-y-1.5 text-xs min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-pink-300/60 shrink-0">Pengunjung:</span>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-white font-bold text-right break-words min-w-0">{ticket.attendeeName}</span>
                          <CopyButton text={ticket.attendeeName} label="Salin nama pengunjung" />
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-pink-300/60 shrink-0">Kategori:</span>
                        <span className="text-emerald-300 font-bold text-right break-words min-w-0">{ticket.ticketTypeName}</span>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-pink-300/60 shrink-0">Asal / Lembaga:</span>
                        <span className="font-mono text-emerald-300 font-bold text-right break-words min-w-0">
                          {ticket.attendeeOrigin || ticket.attendeeNik || '-'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-pink-300/60 shrink-0">Email:</span>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-stone-300 font-mono text-right break-all min-w-0">{ticket.attendeeEmail}</span>
                          <CopyButton text={ticket.attendeeEmail} label="Salin email pengunjung" />
                        </div>
                      </div>
                      {ticket.packageName && (
                        <div className="flex items-start justify-between gap-2 pt-1 border-t border-pink-900/30 text-[11px]">
                          <span className="text-pink-300/70 shrink-0">Status Bundle:</span>
                          <span className="text-emerald-300 font-medium text-right break-words min-w-0">Peserta ke-{ticket.packageMemberIndex} dari total {ticket.packageTotalMembers} orang</span>
                        </div>
                      )}
                    </div>

                    {ticket.verificationStatus === 'pending_verification' && (
                      <div className="p-2.5 bg-gradient-to-r from-pink-950/60 to-emerald-950/60 border border-emerald-500/40 rounded-xl text-[11px] text-emerald-200 leading-relaxed flex items-start gap-2">
                        <Clock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        <span>
                          Tiket sedang dalam proses verifikasi pembayaran. Silakan konfirmasi juga ke WA Business CP{' '}
                          <a
                            href={`https://wa.me/6281936553249?text=${encodeURIComponent(
                              `Halo Admin Alas Cerita, saya ingin konfirmasi pembayaran tiket atas nama ${ticket.attendeeName} (${ticket.ticketNumber}). Terima kasih.`
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono font-bold text-pink-300 underline hover:text-pink-200"
                          >
                            081936553249
                          </a>
                          . E-Ticket resmi akan dikirimkan ke email <strong className="text-white">{ticket.attendeeEmail}</strong> dalam kurun waktu 1 × 24 jam.
                        </span>
                      </div>
                    )}

                    <div className="space-y-1 pt-1 text-xs text-stone-300">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                        <span>{event ? new Date(event.startTime).toLocaleDateString('id-ID', { dateStyle: 'long' }) : '-'}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="line-clamp-1">{event?.venue}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="p-4 px-6 bg-[#170a16]/95 border-t border-pink-900/30 flex flex-wrap items-center justify-between gap-2">
                  <button
                    onClick={() => setSelectedTicket(ticket)}
                    className="flex-1 py-2 px-3 bg-[#261324] hover:bg-[#341a32] text-pink-200 border border-pink-500/30 text-xs font-semibold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Eye className="w-4 h-4 text-pink-300" />
                    <span>Lihat E-Ticket</span>
                  </button>

                  {/* Direct Download E-Ticket Button */}
                  <button
                    onClick={() => {
                      const ev = events.find((e) => e.id === ticket.eventId) || events[0];
                      if (ev) downloadTicketAsPNG(ticket, ev);
                    }}
                    className="flex-1 py-2 px-3 bg-pink-500 hover:bg-pink-400 text-white text-xs font-black rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-pink-500/25 whitespace-nowrap"
                    title="Unduh file gambar E-Ticket PNG untuk dikirimkan ke peserta"
                  >
                    <Download className="w-4 h-4" />
                    <span>Unduh Tiket (PNG)</span>
                  </button>

                  {currentUser.role !== 'customer' && (
                    <button
                      type="button"
                      onClick={() => onOpenGateScannerWithTicket(ticket)}
                      title="Catat kehadiran tiket ini di Daftar Hadir"
                      className="py-2 px-3 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/40 text-xs font-semibold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <QrCode className="w-4 h-4 text-emerald-400" />
                      <span>Catat Hadir</span>
                    </button>
                  )}

                  {currentUser.role === 'super_admin' && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteTicket(ticket)}
                      title="Hapus peserta ini saja (peserta lain dalam paket tetap aktif)"
                      aria-label={`Hapus tiket ${ticket.attendeeName}`}
                      className="py-2 px-3 bg-rose-950/70 hover:bg-rose-900 text-rose-300 border border-rose-800/60 text-xs font-semibold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4 text-rose-400" />
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* E-Ticket Modal preview */}
      {selectedTicket && (
        <ETicketModal
          ticket={selectedTicket}
          event={events.find((e) => e.id === selectedTicket.eventId) || events[0]}
          onClose={() => setSelectedTicket(null)}
        />
      )}

      {/* Confirmation Modal: Delete Individual E-Ticket */}
      {confirmDeleteTicket && (() => {
        const siblingTickets = tickets.filter(
          (t) => t.id !== confirmDeleteTicket.id && confirmDeleteTicket.bookingId && t.bookingId === confirmDeleteTicket.bookingId
        );
        return (
          <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <div className="w-full max-w-md bg-[#1c0f1c] border-2 border-rose-500/40 rounded-3xl p-6 shadow-2xl space-y-4 text-left">
              <div className="w-12 h-12 rounded-2xl bg-rose-950/80 border border-rose-700/80 flex items-center justify-center text-rose-400">
                <AlertTriangle className="w-6 h-6" />
              </div>

              <div className="space-y-2">
                <h3 className="text-lg font-bold text-white">Hapus 1 E-Ticket Peserta Ini?</h3>
                <p className="text-xs text-stone-300 leading-relaxed">
                  Hapus E-Ticket <strong className="text-pink-300 font-mono">{confirmDeleteTicket.ticketNumber}</strong> milik <strong className="text-white">{confirmDeleteTicket.attendeeName}</strong>? Akses tiket dan barcode QR ini tidak akan berlaku lagi di gate.
                </p>
                {siblingTickets.length > 0 && (
                  <div className="p-3 bg-emerald-950/60 border border-emerald-500/40 rounded-xl text-[11px] text-emerald-200 leading-relaxed">
                    <strong className="text-emerald-300 block mb-0.5">
                      Peserta lain dalam paket tetap aktif ({siblingTickets.length} orang):
                    </strong>
                    <span>
                      Tiket milik <strong className="text-white">{siblingTickets.map((s) => s.attendeeName).join(', ')}</strong> tidak akan ikut terhapus.
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteTicket(null)}
                  disabled={isDeleting}
                  className="px-4 py-2.5 bg-[#251323] hover:bg-[#341a32] text-stone-300 hover:text-white border border-pink-500/30 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteTicket}
                  disabled={isDeleting}
                  className="px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl transition-all shadow-md shadow-rose-950/30 flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isDeleting ? 'Menghapus...' : 'Ya, Hapus Peserta Ini'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
