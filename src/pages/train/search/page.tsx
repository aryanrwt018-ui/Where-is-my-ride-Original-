import { useEffect, useState, useRef } from "react";
import { Search, TrainFront } from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Card, CardContent } from "@/components/ui/card.tsx";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty.tsx";
import { toast } from "sonner";
import { loadStations } from "@/lib/stations.ts";
import { loadTrainDirectory } from "@/lib/trains.ts";
import { formatLocalTimeFromISO, formatRelativeUpdateTime } from "@/lib/train-time.ts";
import { useConvex } from "convex/react";
import { api } from "@/convex/_generated/api";

export default function SearchTrainPage() {
  const convex = useConvex();
  const [query, setQuery] = useState("");
  const [stationMap, setStationMap] = useState<Map<string, { id: string; label: string }>>(new Map());
  const [foundTrain, setFoundTrain] = useState<any | null>(null);
  const [trainImg, setTrainImg] = useState<string | null>(null);
  const [lastUpdateTs, setLastUpdateTs] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"live" | "info">("live");
  const currentRef = useRef<HTMLDivElement | null>(null);
  const lastUpdateIST = lastUpdateTs ? new Date(lastUpdateTs).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short"
  }) : "";

  const lastUpdateLocal = lastUpdateTs ? formatRelativeUpdateTime(lastUpdateTs) : "";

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
        const image: string | null =
          data?.originalimage?.source || data?.thumbnail?.source || null;
        if (image) {
          try { console.log("[TRAIN IMAGE] wikipedia image found for", nameOrNum); } catch {}
          return image;
        }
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
            const image: string | null =
              summaryData?.originalimage?.source || summaryData?.thumbnail?.source || null;
            if (image) {
              try { console.log("[TRAIN IMAGE] wikipedia image found for", nameOrNum); } catch {}
              return image;
            }
          }
        }
      }
    } catch {}
    try { console.log("[TRAIN IMAGE] fallback image used for", nameOrNum); } catch {}
    return null;
  }

  useEffect(() => {
    let canceled = false;
    loadStations()
      .then((list) => {
        if (canceled) return;
        const mp = new Map<string, { id: string; label: string }>();
        list.forEach((s) => mp.set(String(s.id).toUpperCase(), { id: s.id, label: s.label }));
        setStationMap(mp);
        console.log("Stations loaded:", list.length);
      })
      .catch(() => {
        console.error("Failed to load stations.json");
        setStationMap(new Map());
      });
    return () => {
      canceled = true;
    };
  }, []);

  const handleSearch = async () => {
    const q = query.trim();
    if (!q) {
      toast.error("Please enter a train number or name");
      return;
    }

    try {
      const directory = await loadTrainDirectory();
      const isNum = /^\d{1,6}$/.test(q);
      const selected = isNum
        ? directory.find((item) => item.train_number === q) ?? { train_number: q, train_name: q }
        : directory.find((item) => item.train_name.toLowerCase() === q.toLowerCase()) ??
          directory.find((item) => item.train_name.toLowerCase().includes(q.toLowerCase()));

      if (!selected) {
        toast.error("Train not found in the local train directory");
        setFoundTrain(null);
        setTrainImg(null);
        return;
      }

      const response = await convex.action(api.trains.railwayEngineStatus, {
        trainNumber: selected.train_number,
      });
      const responseStatus = String(response?.status ?? "");
      if (responseStatus && !["SUCCESS", "STALE_DATA"].includes(responseStatus)) {
        throw new Error(response?.error?.message || `Railway Engine returned ${responseStatus}`);
      }
      // Railway Engine wraps live train fields in response.data.
      const live = response?.data ?? response;
      const normalized = {
        ...live,
        train_number: String(live?.trainNumber ?? selected.train_number),
        train_name: String(live?.trainName ?? selected.train_name),
        source: String(live?.origin?.name ?? live?.origin?.code ?? ""),
        destination: String(live?.destination?.name ?? live?.destination?.code ?? ""),
        current_station_name: String(live?.currentStation?.name ?? ""),
        current_station: String(live?.currentStation?.code ?? ""),
        next_station_name: String(live?.nextStation?.name ?? ""),
        next_station: String(live?.nextStation?.code ?? ""),
        next_eta: String(live?.nextStation?.eta ?? live?.eta?.value ?? ""),
        departure_time: String(live?.origin?.departureActual ?? live?.origin?.departureTime ?? ""),
        mins_since_dep: "",
        departure_minutes: "",
        next_arrival_minutes: "",
        curr_distance: String(live?.position?.distanceFromOriginKm ?? ""),
        next_distance: "",
        speed_kmph: String(live?.speedKmph ?? ""),
        delay_minutes: String(live?.delay?.minutes ?? live?.delayMinutes ?? ""),
        latitude: live?.position?.latitude ?? null,
        longitude: live?.position?.longitude ?? null,
        running_status: String(live?.state ?? live?.status ?? ""),
        freshness_state: String(live?.freshness?.state ?? live?.freshness ?? ""),
        confidence: String(live?.confidence ?? ""),
        run_days: Array.isArray(live?.runDays) ? live.runDays : [],
      };

      setFoundTrain(normalized);
      setLastUpdateTs(
        live?.position?.observedAt ||
        live?.freshness?.observedAt ||
        live?.freshness?.updatedAt ||
        response?.meta?.generatedAt ||
        new Date().toISOString(),
      );
      const img = await getWikipediaTrainImage(normalized.train_name || normalized.train_number);
      setTrainImg(img);
      console.log("[RAILWAY ENGINE] fetched individual train status:", selected.train_number);
    } catch (error) {
      console.error("[RAILWAY ENGINE] Individual train search failed:", error);
      toast.error(error instanceof Error ? error.message : "Could not fetch train status");
      setFoundTrain(null);
      setTrainImg(null);
    }
  };

  useEffect(() => {
    if (!foundTrain) return;
    if (!currentRef.current) return;
    try {
      currentRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {}
  }, [foundTrain]);

  return (
    <div className="flex h-full flex-col overflow-auto bg-background">
      <div className="border-b border-border px-6 py-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
            <Search className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-foreground">Search Train</h1>
            <p className="text-sm text-muted-foreground">
              Find trains by number, name, or route
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 p-6">
        {/* Search bar */}
        <Card className="mb-8">
          <CardContent className="py-4">
            <div className="flex gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Enter train number or name (e.g. 12301, Rajdhani)"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                  className="pl-10"
                />
              </div>
              <Button onClick={handleSearch}>Search</Button>
            </div>
          </CardContent>
        </Card>

        {!foundTrain ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TrainFront />
              </EmptyMedia>
              <EmptyTitle>Search for a train</EmptyTitle>
              <EmptyDescription>
                Enter a train number or name to view details and location
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="space-y-3">
            <Card>
              <CardContent className="flex items-stretch gap-4 py-3">
                <img
                  src={trainImg || 'data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"320\" height=\"200\"><rect width=\"320\" height=\"200\" fill=\"%23222\"/><text x=\"50%\" y=\"50%\" dominant-baseline=\"middle\" text-anchor=\"middle\" fill=\"%23aaa\" font-size=\"16\" font-family=\"sans-serif\">No image</text></svg>'}
                  alt={String(foundTrain?.train_name ?? "")}
                  className="h-36 w-48 rounded-md object-cover"
                />
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div className="font-semibold text-foreground">{String(foundTrain?.train_name ?? "")}</div>
                  <div className="text-right text-muted-foreground">{String(foundTrain?.train_number ?? "")}</div>
                  <div>Current: {String(foundTrain?.current_station_name || "-")} ({String(foundTrain?.current_station || "-")})</div>
                  <div>Next: {String(foundTrain?.next_station_name || "-")} ({String(foundTrain?.next_station || "-")})</div>
                  <div>Status: {String(foundTrain?.running_status || "-")}</div>
                  <div>Speed: {String(foundTrain?.speed_kmph || "-")} km/h</div>
                  <div>Delay: {String(foundTrain?.delay_minutes || "0")} min</div>
                  <div>GPS: {foundTrain?.latitude != null && foundTrain?.longitude != null ? `${foundTrain.latitude}, ${foundTrain.longitude}` : "Not available"}</div>
                  <div>ETA: {foundTrain?.next_eta ? formatLocalTimeFromISO(foundTrain.next_eta) : "-"}</div>
                  <div>Current distance: {foundTrain?.curr_distance ? `${foundTrain.curr_distance} km from origin` : "-"}</div>
                  <div>Freshness: {String(foundTrain?.freshness_state || "-")}</div>
                  <div>Confidence: {String(foundTrain?.confidence || "-")}</div>
                  <div className="col-span-2 mt-2">
                    <div className="text-xs text-muted-foreground">Running Days</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {foundTrain?.run_days?.length ? foundTrain.run_days.map((day: string) => (
                        <span key={day} className="inline-flex items-center rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/80">
                          {day}
                        </span>
                      )) : <span className="text-xs text-muted-foreground">Not provided by live status</span>}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4">
                <div className="mb-3 flex items-center gap-3">
                  <button
                    className={`rounded-md px-3 py-1.5 text-sm ${activeTab === "live" ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground"}`}
                    onClick={() => setActiveTab("live")}
                  >
                    Live Status
                  </button>
                  <button
                    className={`rounded-md px-3 py-1.5 text-sm ${activeTab === "info" ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground"}`}
                    onClick={() => setActiveTab("info")}
                  >
                    Info
                  </button>
                </div>
                {activeTab === "live" ? (
                  <div className="relative">
                    <div className="absolute left-4 top-0 bottom-0 w-1 rounded bg-muted" />
                    <div className="space-y-3 pl-8">
                      <div className="flex items-center justify-between">
                        <div className="text-sm font-semibold">
                          {String(foundTrain?.source ?? foundTrain?.src ?? "")}
                        </div>
                        <div className="text-xs text-muted-foreground">Start</div>
                      </div>
                      <div className="rounded-md border border-border bg-muted/30 p-2 text-xs">
                        <div className="flex items-center justify-between">
                          <div ref={currentRef} className="font-semibold text-foreground">
                            {String(foundTrain?.current_station_name ?? "")} ({String(foundTrain?.current_station ?? "")})
                          </div>
                          <div className="text-right">
                            {foundTrain?.departure_time ? (
                              <div className="text-muted-foreground">Dep: {foundTrain.departure_time.includes("T") ? formatLocalTimeFromISO(foundTrain.departure_time) : foundTrain.departure_time}</div>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          Currently at {String(foundTrain?.current_station_name ?? "")}
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="text-sm">
                          {String(foundTrain?.next_station_name ?? "")} ({String(foundTrain?.next_station ?? "")})
                        </div>
                        <div className="text-right text-xs">
                          {foundTrain?.next_eta ? (
                            <div className="text-muted-foreground">ETA: {formatLocalTimeFromISO(foundTrain.next_eta)}</div>
                          ) : null}
                          {foundTrain?.curr_distance ? (
                            <div className="text-muted-foreground">{String(foundTrain.curr_distance)} km from origin</div>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="text-sm font-semibold">
                          {String(foundTrain?.destination ?? foundTrain?.dest ?? "")}
                        </div>
                        <div className="text-xs text-muted-foreground">Destination</div>
                      </div>
                    </div>
                    <div className="sticky bottom-0 mt-4 rounded-lg bg-secondary p-3 text-sm">
                      <div className="font-semibold">
                        Currently at {String(foundTrain?.current_station_name ?? "")}
                      </div>
                      {lastUpdateTs ? (
                        <div className="text-xs text-muted-foreground">Last update: {lastUpdateIST}</div>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div>Type: {String(foundTrain?.trainType ?? foundTrain?.type ?? "-")}</div>
                    <div>Freshness: {String(foundTrain?.freshness_state || "-")}</div>
                    <div>Current: {String(foundTrain?.current_station_name ?? "")} ({String(foundTrain?.current_station ?? "")})</div>
                    <div>Next: {String(foundTrain?.next_station_name ?? "")} ({String(foundTrain?.next_station ?? "")})</div>
                    <div>Delay: {String(foundTrain?.delay_minutes || "0")} min</div>
                    <div>Confidence: {String(foundTrain?.confidence || "-")}</div>
                    <div>ETA: {foundTrain?.next_eta ? formatLocalTimeFromISO(foundTrain.next_eta) : "-"}</div>
                    <div>Current distance: {String(foundTrain?.curr_distance || "-")} km</div>
                    <div>GPS: {foundTrain?.latitude != null && foundTrain?.longitude != null ? `${foundTrain.latitude}, ${foundTrain.longitude}` : "Not available"}</div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
