import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Card, CardContent } from "@/components/ui/card.tsx";
import { toast } from "sonner";
import Globe3DCesium from "@/components/globe-3d-cesium.tsx";
import type { MarkerData } from "@/components/globe-3d-cesium.tsx";
import { RotateCw } from "lucide-react";
import { loadStations } from "@/lib/stations.ts";
import { loadTrainDirectory } from "@/lib/trains.ts";
import { formatMinutesToClockString, formatRelativeUpdateTime } from "@/lib/train-time.ts";
import { useConvex } from "convex/react";
import { api } from "@/convex/_generated/api";

// Coordinate normalization for inconsistent API fields
function normalize(lat: number, lng: number) {
  const a = Number(lat), b = Number(lng);
  const inRange = (x: number, min: number, max: number) => x >= min && x <= max;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (!inRange(a, -90, 90) || !inRange(b, -180, 180) || (inRange(a, 60, 97) && inRange(b, 6, 37))) {
    return { lat: b, lng: a };
  }
  return { lat: a, lng: b };
}

const DEFAULT_STATIONS: MarkerData[] = [
  { id: "NDLS", label: "New Delhi", lat: 28.6448, lng: 77.2159 },
  { id: "CSMT", label: "Mumbai CSMT", lat: 18.9402, lng: 72.8356 },
  { id: "BCT", label: "Mumbai Central", lat: 18.9696, lng: 72.8192 },
  { id: "HWH", label: "Howrah", lat: 22.585, lng: 88.3426 },
  { id: "MAS", label: "Chennai Central", lat: 13.0829, lng: 80.275 },
  { id: "SBC", label: "Bengaluru City", lat: 12.9789, lng: 77.5703 },
  { id: "NGP", label: "Nagpur", lat: 21.1466, lng: 79.0888 },
  { id: "BPL", label: "Bhopal", lat: 23.2599, lng: 77.4126 },
  { id: "CNB", label: "Kanpur Central", lat: 26.4525, lng: 80.3507 },
  { id: "LKO", label: "Lucknow NR", lat: 26.8393, lng: 80.9346 },
  { id: "JP", label: "Jaipur", lat: 26.9124, lng: 75.7873 },
  { id: "GHY", label: "Guwahati", lat: 26.1806, lng: 91.751 },
  { id: "ASR", label: "Amritsar", lat: 31.634, lng: 74.8723 },
  { id: "BBS", label: "Bhubaneswar", lat: 20.2706, lng: 85.8336 },
  { id: "PUNE", label: "Pune Jn", lat: 18.5289, lng: 73.874 },
  { id: "TVC", label: "Trivandrum", lat: 8.4875, lng: 76.952 },
  { id: "ERS", label: "Ernakulam Jn", lat: 9.9715, lng: 76.2865 },
  { id: "CBE", label: "Coimbatore", lat: 11.0168, lng: 76.9558 },
  { id: "TATA", label: "Tatanagar", lat: 22.793, lng: 86.203 },
  { id: "ST", label: "Surat", lat: 21.1702, lng: 72.8311 },
];


// Read GPS coordinates only from RailRadar's live-position fields.
// Do not scan route stops or origin/destination coordinates: those are not the train's current position.
function findRailRadarCoordinates(payload: any): { lat: number; lng: number } | null {
  const data = payload?.data ?? payload;
  const candidates = [
    data?.currentLocation,
    data?.position,
    data?.livePosition,
    data?.gpsPosition,
    data?.location,
    payload?.currentLocation,
    payload?.position,
  ];

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const lat = Number(candidate.latitude ?? candidate.lat);
    const lng = Number(candidate.longitude ?? candidate.lng ?? candidate.lon);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= 6 && lat <= 37 &&
      lng >= 68 && lng <= 98
    ) {
      return { lat, lng };
    }

    const coordinates = candidate.coordinates;
    if (Array.isArray(coordinates) && coordinates.length >= 2) {
      // GeoJSON coordinates are [longitude, latitude].
      const geoLng = Number(coordinates[0]);
      const geoLat = Number(coordinates[1]);
      if (
        Number.isFinite(geoLat) &&
        Number.isFinite(geoLng) &&
        geoLat >= 6 && geoLat <= 37 &&
        geoLng >= 68 && geoLng <= 98
      ) {
        return { lat: geoLat, lng: geoLng };
      }
    }
  }
  return null;
}


// Extract the RailRadar route's GeoJSON LineString. Coordinates are [longitude, latitude].
function findRailRadarRouteCoordinates(payload: any): Array<[number, number]> {
  const data = payload?.data ?? payload;
  const candidates = [
    // RailRadar's documented response wraps the GeoJSON Feature in data.geojson.
    data?.geojson,
    data?.geojson?.geometry,
    data?.geometry,
    data?.routeGeometry,
    data?.route?.geometry,
    data?.routeGeometry?.geometry,
    payload?.geojson,
    payload?.geojson?.geometry,
    payload?.geometry,
    payload?.routeGeometry,
  ];
  for (const candidate of candidates) {
    const geometry = candidate?.type === "Feature" ? candidate.geometry : candidate;
    const raw = geometry?.type === "LineString"
      ? geometry.coordinates
      : geometry?.type === "MultiLineString"
        ? geometry.coordinates?.[0]
        : null;
    if (!Array.isArray(raw)) continue;
    const points = raw.map((point: any) => [Number(point?.[0]), Number(point?.[1])] as [number, number])
      .filter((point: [number, number]) =>
        Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
        point[0] >= 68 && point[0] <= 98 && point[1] >= 6 && point[1] <= 37
      );
    if (points.length >= 2) return points;
  }
  const nestedCollection = candidates.find((candidate: any) => candidate?.type === "FeatureCollection");
  const features = payload?.features ?? data?.features ?? nestedCollection?.features;
  if (Array.isArray(features)) {
    for (const feature of features) {
      const raw = feature?.geometry?.coordinates;
      if (!Array.isArray(raw)) continue;
      const points = raw.map((point: any) => [Number(point?.[0]), Number(point?.[1])] as [number, number])
        .filter((point: [number, number]) =>
          Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
          point[0] >= 68 && point[0] <= 98 && point[1] >= 6 && point[1] <= 37
        );
      if (points.length >= 2) return points;
    }
  }
  return [];
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (value: number) => value * Math.PI / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

// Place a reported distance along the actual route polyline, not a straight chord.
function estimatePointOnRoute(points: Array<[number, number]>, distanceKm: number): { lat: number; lng: number } | null {
  if (points.length < 2 || !Number.isFinite(distanceKm) || distanceKm < 0) return null;
  let remaining = distanceKm;
  for (let i = 1; i < points.length; i += 1) {
    const segmentKm = haversineKm(points[i - 1], points[i]);
    if (!Number.isFinite(segmentKm) || segmentKm <= 0) continue;
    if (remaining <= segmentKm) {
      const fraction = Math.max(0, Math.min(1, remaining / segmentKm));
      const lng = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * fraction;
      const lat = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * fraction;
      return { lat, lng };
    }
    remaining -= segmentKm;
  }
  return null;
}

function findRailRadarEstimatedDistance(payload: any): number | null {
  const data = payload?.data ?? payload;
  const current = data?.currentLocation ?? {};
  const values = [
    current?.distanceFromOriginKm,
    current?.distanceFromOrigin,
    data?.distanceFromOriginKm,
  ];
  let distanceFromOriginKm: number | null = null;
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const distance = Number(value);
    if (Number.isFinite(distance) && distance >= 0) {
      distanceFromOriginKm = distance;
      break;
    }
  }
  if (distanceFromOriginKm === null) return null;

  // Extrapolate only when RailRadar provides a measured current speed and timestamp.
  // Do not use speedToNextStationKmph; that is a segment/schedule value, not live speed.
  const speedKmh = Number(current?.speedKmh ?? current?.speedKmph ?? data?.speedKmh);
  const observedAt = current?.observedAt ?? data?.lastUpdatedAt;
  const observedMs = observedAt ? Date.parse(String(observedAt)) : NaN;
  if (Number.isFinite(speedKmh) && speedKmh > 0 && speedKmh <= 180 && Number.isFinite(observedMs)) {
    const elapsedHours = Math.max(0, Math.min(15 * 60, Date.now() - observedMs) / 3600000);
    return distanceFromOriginKm + speedKmh * elapsedHours;
  }
  return distanceFromOriginKm;
}

export default function TrainPage() {
  const convex = useConvex();
  const env = (import.meta as unknown as { env?: Record<string, string> }).env;
  const hasIonToken = Boolean(env?.VITE_CESIUM_ION_TOKEN);
  const [satellite, setSatellite] = useState(true);
  const [terrain, setTerrain] = useState(false);
  const [stations, setStations] = useState<MarkerData[]>([]);
  const [center, setCenter] = useState<{ lat: number; lng: number }>({ lat: 22, lng: 78 });
  const [zoomLevel, setZoomLevel] = useState(3);
  const [searchCode, setSearchCode] = useState("");
  const [searchTrain, setSearchTrain] = useState("");
  const [trainDirectory, setTrainDirectory] = useState<Array<{ train_number: string; train_name: string }>>([]);
  const [trainDirectoryLoading, setTrainDirectoryLoading] = useState(false);
  const [trainLiveLoading, setTrainLiveLoading] = useState(false);
  const [trains, setTrains] = useState<MarkerData[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const stationsReady = stations.length > 0;
  const [selected, setSelected] = useState<(MarkerData & { ts: number; img?: string }) | null>(null);
  const [resetToken, setResetToken] = useState(0);
  const [rotateToken, setRotateToken] = useState(0);
  const [rotateCmd, setRotateCmd] = useState<{ dh: number; dp: number }>({ dh: 0, dp: 0 });
  const [status, setStatus] = useState<{ unavailable: boolean; cached: boolean }>({
    unavailable: false,
    cached: false,
  });
  const base = satellite ? "satellite" : "map";
  const [lastUpdateTs, setLastUpdateTs] = useState<string | null>(null);
  const [selectedTrainInfo, setSelectedTrainInfo] = useState<any | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<{
    id: string;
    current: [number, number];
    next: [number, number];
    lastUpdated?: string;
    etaMinutes?: number;
  } | null>(null);
  const [selectedTrainImg, setSelectedTrainImg] = useState<string | null>(null);
  const [selectedMapPosition, setSelectedMapPosition] = useState<{ lat: number; lng: number; source: "GPS" | "Estimated" } | null>(null);

  const PLACEHOLDER_IMG =
    'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="%23222"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="%23aaa" font-size="16" font-family="sans-serif">No image</text></svg>';

  async function getWikipediaStationImage(stationName: string): Promise<string | null> {
    const clean = String(stationName || "").trim();
    if (!clean) return null;
    const fmt = clean.replace(/\s+/g, "_");
    const attempts = [`${fmt}_railway_station`, `${fmt}`];
    for (const title of attempts) {
      try {
        const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const data = await res.json();
        const image: string | null =
          data?.originalimage?.source || data?.thumbnail?.source || null;
        if (image) return image;
      } catch (err) {
        console.error("Wikipedia request failed", err);
      }
    }
    // Fallback: search for similar pages and try the first result's summary
    try {
      const q = `${clean} railway station`;
      const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        q,
      )}&format=json&origin=*`;
      const searchRes = await fetch(searchUrl, { cache: "no-store" });
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        const firstTitle: string | undefined = searchData?.query?.search?.[0]?.title;
        if (firstTitle) {
          const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
            firstTitle,
          )}`;
          const summaryRes = await fetch(summaryUrl, { cache: "no-store" });
          if (summaryRes.ok) {
            const summaryData = await summaryRes.json();
            const image: string | null =
              summaryData?.originalimage?.source || summaryData?.thumbnail?.source || null;
            if (image) return image;
          }
        }
      }
    } catch (err) {
      console.error("Wikipedia search fallback failed", err);
    }
    return null;
  }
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

  const lastUpdateIST = lastUpdateTs ? new Date(lastUpdateTs).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short"
  }) : "";

  const lastUpdateLocal = lastUpdateTs ? formatRelativeUpdateTime(lastUpdateTs) : "";

  async function handleStationSelect(st: MarkerData) {
    const ts = Date.now();
    const img = (await getWikipediaStationImage(st.label)) || PLACEHOLDER_IMG;
    setSelected({ ...st, ts, img });
    setCenter({ lat: st.lat, lng: st.lng });
  }

  useEffect(() => {}, [selected?.id, selected?.ts]);

  useEffect(() => {
    let canceled = false;
    const load = async () => {
      try {
        const markers = await loadStations();
        if (!canceled && markers.length) {
          setStations(markers);
          setCenter({ lat: markers[0].lat, lng: markers[0].lng });
          setStatus({ unavailable: false, cached: false });
          try {
            localStorage.setItem("stations_cache", JSON.stringify(markers));
          } catch {}
          return;
        }
      } catch {}
      if (!canceled) {
        setStations([]);
        setStatus({ unavailable: true, cached: false });
      }
    };
    load();
    return () => {
      canceled = true;
    };
  }, [reloadKey]);

  // Load the committed local train directory. No RailRadar directory request is made by the app.
  useEffect(() => {
    let canceled = false;
    const loadDirectory = async () => {
      setTrainDirectoryLoading(true);
      try {
        const items = await loadTrainDirectory();
        if (!canceled) setTrainDirectory(items);
      } catch (error) {
        console.error("[TRAINS] Could not load public/trains.json:", error);
        if (!canceled) toast.error("Local train data is missing. Generate public/trains.json using the one-time script.");
      } finally {
        if (!canceled) setTrainDirectoryLoading(false);
      }
    };
    void loadDirectory();
    return () => { canceled = true; };
  }, []);

  async function fetchSelectedTrain(train: { train_number: string; train_name: string }) {
    setTrainLiveLoading(true);
    setSelectedTrainInfo(null);
    setSelectedTarget(null);
    setSelectedMapPosition(null);
    setLastUpdateTs(null);
    try {
      // Railway Engine supplies the train's running status. RailRadar is called
      // only for this explicit main-page selection, and is used only for GPS.
      const [statusResult, gpsResult] = await Promise.allSettled([
        convex.action(api.trains.railwayEngineStatus, {
          trainNumber: train.train_number,
        }),
        convex.action(api.railradar.getTrainLive, {
          trainNumber: train.train_number,
        }),
      ]);

      if (statusResult.status === "rejected") {
        throw statusResult.reason;
      }

      const railwayEnginePayload = statusResult.value;
      const responseStatus = String(railwayEnginePayload?.status ?? "");
      if (responseStatus && !["SUCCESS", "STALE_DATA"].includes(responseStatus)) {
        throw new Error(
          railwayEnginePayload?.error?.message || `Railway Engine returned ${responseStatus}`,
        );
      }

      const trainData = railwayEnginePayload?.data ?? railwayEnginePayload;
      setSelectedTrainInfo(trainData);

      if (gpsResult.status === "fulfilled") {
        const railRadarPayload = gpsResult.value;
        const gpsCoordinates = findRailRadarCoordinates(railRadarPayload);
        const liveData = railRadarPayload?.data ?? railRadarPayload;
        let mapCoordinates = gpsCoordinates;
        let positionSource: "GPS" | "Estimated" = "GPS";

        if (!mapCoordinates) {
          // GPS is absent. Fetch static track geometry only for this selected train.
          try {
            const distanceFromOriginKm = findRailRadarEstimatedDistance(railRadarPayload);
            if (distanceFromOriginKm !== null) {
              let routeCoordinates = findRailRadarRouteCoordinates(railRadarPayload);
              if (routeCoordinates.length < 2) {
                const geometryPayload = await convex.action(api.railradar.getTrainRouteGeometry, {
                  trainNumber: train.train_number,
                });
                routeCoordinates = findRailRadarRouteCoordinates(geometryPayload);
              }
              mapCoordinates = estimatePointOnRoute(routeCoordinates, distanceFromOriginKm);
              if (mapCoordinates) positionSource = "Estimated";
            }
          } catch (geometryError) {
            console.warn("[RAILRADAR] Could not estimate position from route geometry:", geometryError);
          }
        }

        if (mapCoordinates) {
          const marker: MarkerData = {
            id: train.train_number,
            label: positionSource === "Estimated"
              ? `${train.train_name || train.train_number} (estimated)`
              : (train.train_name || train.train_number),
            lat: mapCoordinates.lat,
            lng: mapCoordinates.lng,
          };
          setTrains((previous) => [
            ...previous.filter((item) => item.id !== train.train_number),
            marker,
          ]);
          setSelectedMapPosition({ ...mapCoordinates, source: positionSource });
          setSelectedTarget({
            id: train.train_number,
            current: [mapCoordinates.lat, mapCoordinates.lng],
            next: [mapCoordinates.lat, mapCoordinates.lng],
          });
          setCenter({ lat: mapCoordinates.lat, lng: mapCoordinates.lng });
          setZoomLevel(6);
          setLastUpdateTs(
            liveData?.currentLocation?.observedAt ||
            liveData?.lastUpdatedAt ||
            railRadarPayload?.meta?.timestamp ||
            null,
          );
          if (positionSource === "Estimated") {
            toast.warning("GPS unavailable. Showing an estimated position along the train's route.");
          }
        } else {
          setSelectedTarget(null);
          setSelectedMapPosition(null);
          console.warn("[RAILRADAR] No GPS fix or usable route-distance estimate:", railRadarPayload);
          toast.error("Train status loaded, but RailRadar provided no GPS or usable route-distance estimate.");
        }
      } else {
        setSelectedTarget(null);
        setSelectedMapPosition(null);
        console.warn("[RAILRADAR] Live lookup failed:", gpsResult.reason);
        toast.error("Train status loaded, but the RailRadar live lookup failed.");
      }

      setSelectedTrainImg(await getWikipediaTrainImage(train.train_name || train.train_number));
    } catch (error) {
      console.error("[RAILWAY ENGINE] Selected train status fetch failed:", error);
      toast.error(error instanceof Error ? error.message : "Could not fetch train status");
    } finally {
      setTrainLiveLoading(false);
    }
  }

  // Render illustrative train markers without making a bulk live-map API request.
  // Their positions are placeholders until an individual train is fetched.
  useEffect(() => {
    if (!trainDirectory.length) {
      setTrains([]);
      return;
    }
    const placeholders: MarkerData[] = trainDirectory.slice(0, 100).map((item, index) => {
      const seed = Number(item.train_number) || index + 1;
      const lat = 8.5 + ((seed * 37 + index * 19) % 2300) / 100;
      const lng = 69.5 + ((seed * 53 + index * 29) % 2500) / 100;
      return {
        id: item.train_number,
        label: `${item.train_name || item.train_number} (illustrative)`,
        lat,
        lng,
      };
    });
    setTrains((previous) => {
      const previousById = new Map(previous.map((marker) => [marker.id, marker]));
      return placeholders.map((marker) => {
        const existing = previousById.get(marker.id);
        return existing && (existing.lat !== marker.lat || existing.lng !== marker.lng)
          ? existing
          : marker;
      });
    });
  }, [trainDirectory]);

  return (
    <div className="relative h-full w-full">
      <Globe3DCesium
        markers={stations}
        trains={trains}
        onStationSelect={(st) => {
          console.log("onStationSelect from globe:", st);
          handleStationSelect(st);
        }}
        onTrainSelect={(t) => {
          const num = String(t.id);
          const found = trainDirectory.find((item) => item.train_number.toUpperCase() === num.toUpperCase());
          if (found) void fetchSelectedTrain(found);
        }}
        suppressInfoPanel
        resetViewToken={resetToken}
        resetLat={20.5937}
        resetLng={78.9629}
        resetAltitudeMeters={20000000}
        rotateToken={rotateToken}
        rotateHeadingDeltaDeg={rotateCmd.dh}
        rotatePitchDeltaDeg={rotateCmd.dp}
        selectedTrainTarget={selectedTarget || undefined}
        trainRoutes={[
          {
            id: "mumbai-delhi",
            points: [
              [72.878, 19.076],
              [75.7139, 26.912], // Jaipur approx
              [77.103, 28.704],
            ],
          },
          {
            id: "kolkata-chennai",
            points: [
              [88.364, 22.573],
              [85.145, 25.612], // Patna approx
              [80.271, 13.083],
            ],
          },
          {
            id: "delhi-bangalore",
            points: [
              [77.103, 28.704],
              [79.089, 21.146], // Nagpur approx
              [77.595, 12.972],
            ],
          },
        ]}
        base={base}
        terrain={terrain}
        centerLat={center.lat}
        centerLng={center.lng}
        flyToToken={selected?.ts}
        zoom={zoomLevel}
        labelsOnClick
      />

      {/* Overlay title + station search */}
      <div className="absolute left-4 top-4 z-10">
        <h2 className="text-lg font-bold text-white drop-shadow-lg">
          Indian Railways
        </h2>
        <p className="text-[11px] text-white/70 drop-shadow">
          Train icons are illustrative until you fetch a train.
        </p>
        {status.unavailable && (
          <Card className="mt-2 w-fit border-amber-400 bg-amber-100/30 text-amber-900 dark:border-amber-500 dark:bg-amber-900/20 dark:text-amber-200">
            <CardContent className="py-2 text-xs">
              {status.cached
                ? "Service unavailable — showing cached stations"
                : "Service unavailable — start local API or check RailRadar key"}
            </CardContent>
          </Card>
        )}
        <div className="mt-2 flex items-center gap-2">
          <Input
            value={searchCode}
            onChange={(e) => setSearchCode(e.target.value.toUpperCase())}
            placeholder="Station code (e.g. NDLS)"
            className="h-8 w-44 bg-black/40 text-white placeholder:text-white/60"
          />
          <Button
            size="sm"
            className="h-8"
            disabled={!stationsReady}
            onClick={async () => {
              const code = searchCode.trim();
              if (!code) return;
              const codeUpper = code.toUpperCase();
              console.log("Fetch station code input:", codeUpper);
              console.log("Total stations available:", stations.length);
              // Prefer navigating within loaded dataset by code or name
              const found =
                stations.find((s) => String(s.id).trim().toUpperCase() === codeUpper) ||
                stations.find((s) => String(s.label).trim().toUpperCase() === codeUpper) ||
                stations.find((s) => String(s.label).trim().toUpperCase().includes(codeUpper));
              console.log("Matched station:", found);
              if (found) {
                handleStationSelect(found);
                return;
              }
              console.warn(`Station not found for code: ${codeUpper}`);
              toast.error(`Station not found for code: ${codeUpper}`);
            }}
          >
            Fetch
          </Button>
          <div className="relative flex items-center gap-2">
            <Input
              value={searchTrain}
              onChange={(e) => {
                setSearchTrain(e.target.value);
                setSelectedTrainInfo(null);
              }}
              placeholder="Train number or name"
              className="h-8 w-52 bg-black/40 text-white placeholder:text-white/60"
            />
            <Button
              size="sm"
              className="h-8"
              disabled={trainDirectoryLoading || trainLiveLoading || !trainDirectory.length}
              onClick={() => {
                const query = searchTrain.trim().toLowerCase();
                if (!query) return;
                const matches = trainDirectory.filter((item) =>
                  item.train_number.toLowerCase() === query ||
                  item.train_name.toLowerCase() === query ||
                  item.train_number.toLowerCase().startsWith(query) ||
                  item.train_name.toLowerCase().includes(query)
                ).slice(0, 8);
                if (!matches.length) {
                  toast.error("Train not found in the cached train directory");
                  return;
                }
                if (matches.length > 1) {
                  toast.info("Multiple trains matched. Select the correct train from the suggestions.");
                  return;
                }
                void fetchSelectedTrain(matches[0]);
              }}
            >
              {trainLiveLoading ? "Fetching..." : trainDirectoryLoading ? "Loading..." : "Fetch Train"}
            </Button>
            {searchTrain.trim() && trainDirectory.length > 0 && (() => {
              const query = searchTrain.trim().toLowerCase();
              const matches = trainDirectory.filter((item) =>
                item.train_number.toLowerCase().startsWith(query) ||
                item.train_name.toLowerCase().includes(query)
              ).slice(0, 8);
              return matches.length > 0 ? (
                <div className="absolute left-0 top-10 z-50 max-h-64 w-[340px] overflow-y-auto rounded-md border border-white/20 bg-slate-950 p-1 shadow-xl">
                  {matches.map((item) => (
                    <button
                      key={item.train_number}
                      type="button"
                      className="flex w-full items-center justify-between gap-3 rounded px-2 py-2 text-left text-xs text-white hover:bg-white/10"
                      onClick={() => {
                        setSearchTrain(item.train_number);
                        void fetchSelectedTrain(item);
                      }}
                    >
                      <span className="font-semibold">{item.train_number}</span>
                      <span className="truncate text-right text-white/70">{item.train_name}</span>
                    </button>
                  ))}
                </div>
              ) : null;
            })()}
          </div>
        </div>
        {lastUpdateTs && (
          <p className="pointer-events-none mt-2 text-sm text-white/60">
            Last updated: {lastUpdateTs}
          </p>
        )}
        <p className="pointer-events-none mt-2 text-sm text-white/60">
          {stations.length} stations tracked
        </p>
      </div>
      {/* Pitch/Rotate controls (bottom-left) */}
      <div className="absolute bottom-4 left-4 z-10 rounded-lg bg-black/40 p-2 backdrop-blur-sm">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setRotateCmd({ dh: -15, dp: 0 });
              setRotateToken(Date.now());
            }}
            title="Rotate Left"
          >
            ⟲
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setRotateCmd({ dh: 15, dp: 0 });
              setRotateToken(Date.now());
            }}
            title="Rotate Right"
          >
            ⟳
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setRotateCmd({ dh: 0, dp: 8 });
              setRotateToken(Date.now());
            }}
            title="Tilt Up"
          >
            ↑
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setRotateCmd({ dh: 0, dp: -8 });
              setRotateToken(Date.now());
            }}
            title="Tilt Down"
          >
            ↓
          </Button>
        </div>
      </div>
      {/* Station dialog below search area */}
      {selected && (
        <Card className="absolute bottom-4 left-1/2 z-10 w-[680px] max-w-[96vw] -translate-x-1/2 bg-background/95">
          <CardContent className="flex items-stretch gap-4 py-4">
            <img
              src={selected.img || PLACEHOLDER_IMG}
              alt={selected.label}
              className="h-36 w-48 rounded-md object-cover"
            />
            <div className="flex-1">
              <div className="text-base font-semibold">{selected.label}</div>
              <div className="text-sm text-muted-foreground">Code: {selected.id}</div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                <div>Lat: {selected.lat.toFixed(6)}</div>
                <div>Lng: {selected.lng.toFixed(6)}</div>
                <div>Zone: {selected.zone || "-"}</div>
                <div>State: {selected.state || "-"}</div>
              </div>
              <div className="mt-3">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setSelected(null);
                    setCenter({ lat: 20.5937, lng: 78.9629 });
                    setResetToken(Date.now());
                  }}
                >
                  Close
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {selectedTrainInfo && (
        <Card className="absolute bottom-4 left-1/2 z-10 w-[720px] max-w-[96vw] -translate-x-1/2 bg-background/95">
          <CardContent className="flex items-stretch gap-4 py-4">
            <img
              src={selectedTrainImg || 'data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"320\" height=\"200\"><rect width=\"320\" height=\"200\" fill=\"%23222\"/><text x=\"50%\" y=\"50%\" dominant-baseline=\"middle\" text-anchor=\"middle\" fill=\"%23aaa\" font-size=\"16\" font-family=\"sans-serif\">No image</text></svg>'}
              alt={String(selectedTrainInfo?.train_name ?? "")}
              className="h-36 w-48 rounded-md object-cover"
            />
            <div className="grid flex-1 grid-cols-2 gap-2 text-sm">
              <div className="font-semibold text-foreground">
                {String(selectedTrainInfo?.trainName ?? selectedTrainInfo?.train_name ?? "")}
              </div>
              <div className="text-right text-muted-foreground">
                {String(selectedTrainInfo?.trainNumber ?? selectedTrainInfo?.train_number ?? "")}
              </div>
              <div>Type: {String(selectedTrainInfo?.trainType ?? selectedTrainInfo?.type ?? selectedTrainInfo?.category ?? "-")}</div>
              <div>Status: {String(selectedTrainInfo?.state ?? selectedTrainInfo?.status ?? "-")}</div>
              <div>Current: {String(selectedTrainInfo?.currentStation?.name ?? selectedTrainInfo?.currentStation?.stationName ?? "-")}</div>
              <div>Next: {String(selectedTrainInfo?.nextStation?.name ?? selectedTrainInfo?.nextStation?.stationName ?? "-")}</div>
              <div>Speed: {String(selectedTrainInfo?.speedKmph ?? selectedTrainInfo?.speed ?? "-")} km/h</div>
              <div>Delay: {String(selectedTrainInfo?.delay?.minutes ?? selectedTrainInfo?.delayMinutes ?? "-")} min</div>
              <div>Freshness: {String(selectedTrainInfo?.freshness?.state ?? selectedTrainInfo?.freshness ?? "-")}</div>
              <div>Previous: {String(selectedTrainInfo?.previousStation?.name ?? selectedTrainInfo?.previousStation?.stationName ?? "-")}</div>
              <div>Next ETA: {String(selectedTrainInfo?.nextStation?.eta ?? selectedTrainInfo?.eta?.value ?? "-")}</div>
              <div>Confidence: {String(selectedTrainInfo?.confidence ?? "-")}</div>
              <div>Map position: {selectedMapPosition?.source ?? "Unavailable"}</div>
              <div>Latitude: {selectedMapPosition ? selectedMapPosition.lat.toFixed(5) : "-"}</div>
              <div>Longitude: {selectedMapPosition ? selectedMapPosition.lng.toFixed(5) : "-"}</div>
              <div>Last updated: {String(selectedTrainInfo?.position?.observedAt ?? selectedTrainInfo?.freshness?.observedAt ?? lastUpdateIST ?? "-")}</div>
              <div>Route progress: {String(selectedTrainInfo?.routeProgress?.percent ?? "-")}%</div>
              <div className="col-span-2 mt-2">
                {Array.isArray(selectedTrainInfo?.route) && selectedTrainInfo.route.length > 0 && (
                  <div className="max-h-24 overflow-y-auto rounded bg-black/5 p-2 text-xs text-muted-foreground">
                    {selectedTrainInfo.route.map((stop: any, index: number) => (
                      <div key={String(stop?.sequence ?? index)}>
                        {String(stop?.stationName ?? stop?.station?.name ?? stop?.stationCode ?? "")}
                        {stop?.status ? ` — ${String(stop.status)}` : ""}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="mt-3 flex justify-end">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSelectedTrainInfo(null);
                  setSelectedTarget(null);
                  setSelectedMapPosition(null);
                  setSelectedTrainImg(null);
                  try {
                    window.dispatchEvent(new CustomEvent("clear-train-filter"));
                  } catch {}
                }}
              >
                Close
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Legend */}
      <div className="pointer-events-none absolute bottom-3 right-3 z-40 rounded-xl bg-black/40 px-4 py-3 backdrop-blur-sm">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.6)]" />
          <span className="text-xs text-white/80">Active Station</span>
        </div>
      </div>

      <div className="absolute right-4 top-4 z-10">
        <Button
          size="sm"
          variant="secondary"
          className="mr-2"
          onClick={() => {
            try {
              localStorage.removeItem("stations_cache");
            } catch {}
            setReloadKey((k) => k + 1);
          }}
          title="Clear cached stations and reload"
        >
          <RotateCw className="mr-1 h-4 w-4" />
          Clear Cache
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="mr-2"
          onClick={() => {
            setSelected(null);
            setCenter({ lat: 20.5937, lng: 78.9629 });
            setResetToken(Date.now());
            try { window.dispatchEvent(new CustomEvent("clear-train-filter")); } catch {}
          }}
          title="Home"
        >
          Home
        </Button>
        <Button
          size="sm"
          variant={satellite ? "default" : "secondary"}
          onClick={() => setSatellite((v) => !v)}
        >
          {satellite ? "Satellite On" : "Satellite Off"}
        </Button>
        <Button
          size="sm"
          className="ml-2"
          variant={terrain ? "default" : "secondary"}
          onClick={() => setTerrain((v) => !v)}
          disabled={!hasIonToken}
        >
          {terrain ? "Terrain On" : "Terrain Off"}
        </Button>
      </div>
    </div>
  );
}
