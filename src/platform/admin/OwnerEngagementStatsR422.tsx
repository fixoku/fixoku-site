import { useEffect, useState } from "react";

type RoleCount = { total: number; verified: number };
type EngagementStats = {
  registrations: { student: RoleCount; guardian: RoleCount; trainer: RoleCount };
  daily: Array<{ day: string; role: string; count: number }>;
  trainerApplications: Record<string, number>;
  sales: { student: { count: number; totalMinor: number }; trainer: { count: number; totalMinor: number } };
};

const ROLE_LABEL: Record<string, string> = { STUDENT: "Öğrenci", GUARDIAN: "Veli", TRAINER: "Öğretmen" };
const money = (minor: number) => new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 0 }).format(minor / 100);

function Tile({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <div style={{ padding: "13px 15px", border: "1px solid #e3e9f2", borderRadius: 11, background: "#fbfcfe", minWidth: 0 }}>
    <div style={{ fontSize: 12, color: "#6a788c" }}>{label}</div>
    <div style={{ fontSize: 22, fontWeight: 700, color: "#17283c", marginTop: 4 }}>{value}</div>
    {note && <div style={{ fontSize: 11.5, color: "#6a788c", marginTop: 3 }}>{note}</div>}
  </div>;
}

/** Database-backed counts for the selected dashboard range (no cookies or Google needed). */
export function OwnerEngagementStatsR422({ from, to }: { from: string; to: string }) {
  const [data, setData] = useState<EngagementStats | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setFailed(false);
    fetch(`/api/owner/engagement-stats?${new URLSearchParams({ from, to })}`, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error("ENGAGEMENT_UNAVAILABLE"); return await response.json() as EngagementStats; })
      .then((value) => { if (!controller.signal.aborted) setData(value); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [from, to]);

  const applications = data ? Object.values(data.trainerApplications).reduce((sum, count) => sum + count, 0) : 0;
  const recent = data ? data.daily.slice(0, 14) : [];
  return <section className="owner-v5-card" aria-label="Kayıt ve etkileşim özeti" style={{ padding: "18px 20px", margin: "18px 0", minWidth: 0 }}>
    <h2 style={{ margin: 0, fontSize: 18 }}>Kayıt ve Etkileşim Özeti</h2>
    <p style={{ fontSize: 12, color: "#6a788c", margin: "5px 0 0" }}>Seçili dönem için veritabanındaki kesin sayılar. Test, WhatsApp ve arama tıklamaları Google Analytics raporlarındadır.</p>
    {failed ? <p role="status">Kayıt verileri şu anda okunamıyor.</p> : !data ? <p role="status">Kayıt verileri yükleniyor…</p> : <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 10, marginTop: 12 }}>
        <Tile label="Yeni öğrenci üyeliği" value={data.registrations.student.total} note={`${data.registrations.student.verified} e-postası doğrulanmış`} />
        <Tile label="Yeni veli üyeliği" value={data.registrations.guardian.total} note={`${data.registrations.guardian.verified} e-postası doğrulanmış`} />
        <Tile label="Yeni öğretmen üyeliği" value={data.registrations.trainer.total} note={`${data.registrations.trainer.verified} e-postası doğrulanmış`} />
        <Tile label="Öğretmen başvurusu" value={applications} />
        <Tile label="Öğrenci paket satışı" value={data.sales.student.count} note={money(data.sales.student.totalMinor)} />
        <Tile label="Öğretmen paket satışı" value={data.sales.trainer.count} note={money(data.sales.trainer.totalMinor)} />
      </div>
      {recent.length > 0 && <table style={{ width: "100%", marginTop: 14, borderCollapse: "collapse", fontSize: 13 }}>
        <caption style={{ textAlign: "left", fontSize: 12, color: "#6a788c", paddingBottom: 6 }}>Günlere göre yeni üyelikler (son kayıtlar)</caption>
        <thead><tr><th scope="col" style={{ textAlign: "left", padding: "6px 4px" }}>Gün</th><th scope="col" style={{ textAlign: "left", padding: "6px 4px" }}>Üyelik türü</th><th scope="col" style={{ textAlign: "right", padding: "6px 4px" }}>Kişi</th></tr></thead>
        <tbody>{recent.map((row) => <tr key={`${row.day}-${row.role}`} style={{ borderTop: "1px solid #eef2f7" }}>
          <td style={{ padding: "6px 4px" }}>{new Date(`${row.day}T12:00:00`).toLocaleDateString("tr-TR")}</td>
          <td style={{ padding: "6px 4px" }}>{ROLE_LABEL[row.role] || row.role}</td>
          <td style={{ padding: "6px 4px", textAlign: "right" }}>{row.count}</td>
        </tr>)}</tbody>
      </table>}
    </>}
  </section>;
}
