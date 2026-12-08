import { useCallback, useEffect, useMemo, useState } from "react";
import { Radio, Wifi, WifiOff, Search } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { formatMinutesToClockString, formatLocalTimeFromISO } from "@/lib/train-time.ts";
import { Button } from "@/components/ui/button.tsx";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from "@/components/ui/empty.tsx";
import { Input } from "@/components/ui/input.tsx";
import { useConvex } from "convex/react";
import { api } from "@/convex/_generated/api";

function formatYYYYMMDD(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}
function parseMinutesAny(v: any) {
  const m = String(v ?? "").match(/\d+/);
  const n = m ? Number(m[0]) : NaN;
  return Number.isFinite(n) ? n : 0;
}
function formatArrivalTime(_: string | null, minutes: any) { return formatMinutesToClockString(minutes); }
function localeTs(iso: string | null) {
  if (!iso) return "--";
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short"
  });
}

export default function LiveStatusPage() {
  const convex = useConvex();
  const [stationCode, setStationCode] = useState("NDLS");
  const [hours, setHours] = useState<2 | 4>(2);
  const [stationTrains, setStationTrains] = useState<any[]>([]);
  const [trainNo, setTrainNo] = useState("12565");
  const [trainDate, setTrainDate] = useState<string>(formatYYYYMMDD(new Date()));
  const [trainStatus, setTrainStatus] = useState<any | null>(null);
  const [lastTs, setLastTs] = useState<string | null>(null);
  const PLACEHOLDER_IMG =
    'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="%23222"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="%23aaa" font-size="16" font-family="sans-serif">No image</text></svg>';



  async function getWikipediaTrainImage(nameOrNum: string): Promise<string | null> {
    const clean = String(nameOrNum || "").trim();
    if (!clean) return null;
    const tries = [
      clean.replace(/\s+/g, "_"),
      `${clean.replace(/\s+/g, "_")}_Express`,
      `${clean.replace(/\s+/g, "_")}_train`,
    ];
    for (const title of tries) {
      try {
        const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const data = await res.json();
        const image: string | null = data?.originalimage?.source || data?.thumbnail?.source || null;
        if (image) return image;
      } catch {}
    }
    try {
      const q = `${clean} train`;
      const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&origin=*`;
      const searchRes = await fetch(searchUrl, { cache: "no-store" });
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        const firstTitle: string | undefined = searchData?.query?.search?.[0]?.title;
        if (firstTitle) {
          const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(firstTitle)}`;
          const summaryRes = await fetch(summaryUrl, { cache: "no-store" });
          if (summaryRes.ok) {
            const summaryData = await summaryRes.json();
            const image: string | null = summaryData?.originalimage?.source || summaryData?.thumbnail?.source || null;
            if (image) return image;
          }
        }
      }
    } catch {}
    return null;
  }

  const fetchLiveStation = useCallback(async () => {
    try {
      const code = String(stationCode).trim().toUpperCase();
      const response = await convex.action(api.railradar.getStationLiveBoard, {
        stationCode: code,
        hours,
      });
      const data = response?.data ?? response;
      const stationName = String(data?.station?.name ?? code);
      const rows = Array.isArray(data?.trains) ? data.trains : [];
      const mapped = await Promise.all(rows.map(async (item: any) => {
        const train = item?.train ?? {};
        const stop = item?.stop ?? {};
        const live = item?.live ?? {};
        const name = String(train?.name ?? "");
        const number = String(train?.number ?? "");
        const img = (await getWikipediaTrainImage(name || number)) || PLACEHOLDER_IMG;
        const arrival = String(live?.expectedArrivalTime ?? stop?.arrival ?? "");
        const departure = String(live?.expectedDepartureTime ?? stop?.departure ?? "");
        const formatBoardTime = (value: string) =>
          value.includes("T") ? formatLocalTimeFromISO(value) : value || "--";
        return {
          number,
          name,
          source: String(train?.source ?? ""),
          destination: String(train?.destination ?? ""),
          stationName,
          stationCode: code,
          liveType: String(live?.type ?? "scheduled"),
          expectedArrivalTime: formatBoardTime(arrival),
          expectedDepartureTime: formatBoardTime(departure),
          delayArrival: String(live?.delayMinutes ?? "0"),
          platform: String(stop?.platform ?? ""),
          img,
        };
      }));
      setStationTrains(mapped);
      setLastTs(String(response?.meta?.timestamp ?? new Date().toISOString()));
    } catch (error) {
      console.error("[RAILRADAR] Station live-board lookup failed:", error);
      setStationTrains([]);
    }
  }, [convex, stationCode, hours]);

  const fetchLiveTrain = useCallback(async () => {
    try {
      const num = String(trainNo).trim();
      if (!/^\d{1,6}$/.test(num)) {
        setTrainStatus(null);
        return;
      }

      const dateDigits = String(trainDate).replace(/\D/g, "");
      const journeyDate = dateDigits.length === 8
        ? `${dateDigits.slice(0, 4)}-${dateDigits.slice(4, 6)}-${dateDigits.slice(6, 8)}`
        : undefined;
      const response = await convex.action(api.trains.railwayEngineStatus, {
        trainNumber: num,
        ...(journeyDate ? { date: journeyDate } : {}),
      });
      const responseStatus = String(response?.status ?? "");
      if (responseStatus && !["SUCCESS", "STALE_DATA"].includes(responseStatus)) {
        throw new Error(response?.error?.message || `Railway Engine returned ${responseStatus}`);
      }

      const live = response?.data ?? response;
      const current = live?.currentStation ?? {};
      const next = live?.nextStation ?? {};
      const routeSource = Array.isArray(live?.route) ? live.route : [];
      const route = routeSource.map((stop: any) => ({
        stationName: String(stop?.station?.name ?? stop?.stationName ?? stop?.name ?? ""),
        stationCode: String(stop?.station?.code ?? stop?.stationCode ?? stop?.code ?? ""),
        scheduleArrival: String(stop?.scheduledArrival ?? stop?.arrivalTime ?? ""),
        scheduleDeparture: String(stop?.scheduledDeparture ?? stop?.departureTime ?? ""),
        actualArrival: String(stop?.actualArrival ?? ""),
        actualDeparture: String(stop?.actualDeparture ?? ""),
        delayArrival: String(stop?.delayArrival ?? ""),
        delayDeparture: String(stop?.delayDeparture ?? ""),
      }));

      const name = String(live?.trainName ?? num);
      const img = (await getWikipediaTrainImage(name)) || PLACEHOLDER_IMG;
      const observedAt =
        live?.position?.observedAt ||
        live?.freshness?.observedAt ||
        live?.freshness?.updatedAt ||
        response?.meta?.generatedAt ||
        null;
      setLastTs(observedAt);
      setTrainStatus({
        currentStation: {
          StationName: String(current?.name ?? ""),
          StationCode: String(current?.code ?? ""),
        },
        nextStation: {
          StationName: String(next?.name ?? ""),
          StationCode: String(next?.code ?? ""),
          ArrivalTime: String(next?.eta ?? live?.eta?.value ?? ""),
        },
        meta: {
          name,
          number: String(live?.trainNumber ?? num),
          source: String(live?.origin?.name ?? live?.origin?.code ?? ""),
          destination: String(live?.destination?.name ?? live?.destination?.code ?? ""),
          img,
          status: String(live?.state ?? live?.status ?? ""),
          speed: String(live?.speedKmph ?? ""),
          delay: String(live?.delay?.minutes ?? live?.delayMinutes ?? ""),
          latitude: live?.position?.latitude ?? null,
          longitude: live?.position?.longitude ?? null,
          freshness: String(live?.freshness?.state ?? live?.freshness ?? ""),
          confidence: String(live?.confidence ?? ""),
          observedAt: String(observedAt ?? ""),
        },
        route,
      });
    } catch (error) {
      console.error("[RAILWAY ENGINE] Individual live-status lookup failed:", error);
      setTrainStatus(null);
    }
  }, [convex, trainNo, trainDate]);

  return (
    <div className="flex h-full flex-col overflow-auto bg-background">
      <div className="border-b border-border px-6 py-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
            <Radio className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-foreground">Live Status</h1>
            <p className="text-sm text-muted-foreground">
              Real-time train tracking information
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 space-y-4 p-6">
        {/* Live trains at station */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between">
              <span>Trains at Station</span>
              <span className="text-xs text-muted-foreground">Live station board {lastTs ? `(${localeTs(lastTs)})` : ""}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-3">
              <Input
                placeholder="Station Code (e.g. NDLS)"
                value={stationCode}
                onChange={(e) => setStationCode(e.target.value.toUpperCase())}
                className="w-40"
              />
              <select
                className="h-9 rounded-md border bg-background px-2 text-sm"
                value={hours}
                onChange={(e) => setHours(Number(e.target.value) === 4 ? 4 : 2)}
              >
                <option value={2}>Next 2 hours</option>
                <option value={4}>Next 4 hours</option>
              </select>
              <Button size="sm" onClick={fetchLiveStation}>
                <Search className="h-4 w-4" />
                Fetch
              </Button>
            </div>
            <div className="space-y-3">
              {stationTrains.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No trains found</EmptyTitle>
                    <EmptyDescription>Try a different station code or duration</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                stationTrains.map((t) => (
                  <Card key={`${t.number}-${t.expectedArrival}`} className="transition-shadow hover:shadow-sm">
                    <CardContent className="flex items-stretch gap-3 py-3">
                      <img src={t.img || PLACEHOLDER_IMG} alt={t.name} className="h-20 w-32 rounded-md object-cover" />
                      <div className="flex-1">
                        <div className="font-semibold text-foreground">{t.name} ({t.number})</div>
                        <div className="text-xs text-muted-foreground">{t.source} → {t.destination}</div>
                        <div className="mt-1 text-xs">
                          <span className="font-medium text-foreground">Station:</span> {t.stationName} ({t.stationCode})
                        </div>
                        <div className="text-xs">
                          <span className="font-medium text-foreground">State:</span> {t.liveType}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-muted-foreground">Arr {t.expectedArrivalTime}</div>
                        <div className="text-xs text-muted-foreground">Dep {t.expectedDepartureTime}</div>
                        <div className="text-xs text-muted-foreground">Platform {t.platform || "-"}</div>
                        <div className="text-xs">
                          <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
                            <WifiOff className="h-3 w-3" />
                            {t.delayArrival} min delay
                          </span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        {/* Live train status */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Live Train Status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-3">
              <Input placeholder="Train Number" value={trainNo} onChange={(e) => setTrainNo(e.target.value)} className="w-40" />
              <Input placeholder="YYYYMMDD" value={trainDate} onChange={(e) => setTrainDate(e.target.value)} className="w-32" />
              <Button size="sm" onClick={fetchLiveTrain}>
                <Search className="h-4 w-4" />
                Fetch
              </Button>
            </div>
            {!trainStatus ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>No status</EmptyTitle>
                  <EmptyDescription>Enter a valid train number and date</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="space-y-3">
                <div className="flex items-stretch gap-3">
                  <img src={trainStatus.meta?.img || PLACEHOLDER_IMG} alt={trainStatus.meta?.name} className="h-24 w-36 rounded-md object-cover" />
                  <div className="flex-1">
                    <div className="font-semibold text-foreground">{trainStatus.meta?.name} ({trainStatus.meta?.number})</div>
                    <div className="text-xs text-muted-foreground">{trainStatus.meta?.source} → {trainStatus.meta?.destination}</div>
                    <div className="mt-1 text-xs">
                      <span className="font-medium text-foreground">Current:</span> {trainStatus.currentStation?.StationName} ({trainStatus.currentStation?.StationCode})
                    </div>
                    <div className="text-xs">
                      <span className="font-medium text-foreground">Next:</span> {trainStatus.nextStation?.StationName || "-"} ({trainStatus.nextStation?.StationCode || "-"}) at {trainStatus.nextStation?.ArrivalTime ? formatLocalTimeFromISO(trainStatus.nextStation.ArrivalTime) : "-"}
                    </div>
                    <div className="mt-1 text-xs">Status: {trainStatus.meta?.status || "-"} · Speed: {trainStatus.meta?.speed || "-"} km/h · Delay: {trainStatus.meta?.delay || "0"} min</div>
                    <div className="text-xs">GPS: {trainStatus.meta?.latitude != null && trainStatus.meta?.longitude != null ? `${trainStatus.meta.latitude}, ${trainStatus.meta.longitude}` : "Not available"} · Freshness: {trainStatus.meta?.freshness || "-"} · Confidence: {trainStatus.meta?.confidence || "-"}</div>
                  </div>
                </div>
                <div className="space-y-1">
                  {trainStatus.route.slice(0, 8).map((r: any) => (
                    <div key={r.stationCode} className="flex justify-between text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{r.stationName} ({r.stationCode})</span>
                      <span>
                        Arr {r.actualArrival || formatArrivalTime(lastTs, r.scheduleArrival)} | Dep {r.actualDeparture || formatArrivalTime(lastTs, r.scheduleDeparture)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
