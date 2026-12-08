import { action } from "./_generated/server";
import { v } from "convex/values";

export const getLiveMap = action({
  args: {},
  handler: async () => {
    const apiKey = process.env.RAILRADAR_API_KEY;
    if (!apiKey) {
      console.error("RAILRADAR_API_KEY is not set in Convex environment variables");
      throw new Error("RAILRADAR_API_KEY is not set");
    }

try {
  const res = await fetch("https://api.railradar.org/api/v1/trains/live-map", {
    headers: {
      "x-api-key": process.env.RAILRADAR_API_KEY!,
    },
  });

   if (!res.ok) {
  const errorBody = await res.text();

  console.error("[RAILRADAR] API error:", {
    status: res.status,
    statusText: res.statusText,
    body: errorBody,
  });

  throw new Error(`RailRadar API error: ${res.status}`);
}

      const data = await res.json();
      return data;
    } catch (error) {
      console.error("Failed to fetch live map from RailRadar:", error);
      throw error;
    }
  },
});


/**
 * Fetch live running information only for the train selected by the user.
 */
export const getTrainLive = action({
  args: {
    trainNumber: v.string(),
  },
  handler: async (_ctx, args) => {
    const apiKey = process.env.RAILRADAR_API_KEY;
    if (!apiKey) {
      throw new Error("RAILRADAR_API_KEY is not set in Convex environment variables");
    }

    const trainNumber = args.trainNumber.trim();
    if (!/^\d{1,10}$/.test(trainNumber)) {
      throw new Error("Invalid train number");
    }

    const res = await fetch(
      `https://api.railradar.in/v1/trains/${encodeURIComponent(trainNumber)}/live`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      },
    );

    if (!res.ok) {
      const body = await res.text();
      console.error("[RAILRADAR] Live train error:", {
        trainNumber,
        status: res.status,
        statusText: res.statusText,
        body,
      });
      throw new Error(`RailRadar live train request failed: ${res.status}`);
    }

    const payload = await res.json();
    if (!payload?.success || !payload?.data) {
      throw new Error("RailRadar returned an invalid live train response");
    }
    return payload;
  },
});


/**
 * Fetch route track geometry only when a selected train has no GPS fix.
 * The route geometry is static infrastructure data, not a live train position.
 */
export const getTrainRouteGeometry = action({
  args: {
    trainNumber: v.string(),
  },
  handler: async (_ctx, args) => {
    const apiKey = process.env.RAILRADAR_API_KEY;
    if (!apiKey) {
      throw new Error("RAILRADAR_API_KEY is not set in Convex environment variables");
    }

    const trainNumber = args.trainNumber.trim();
    if (!/^\\d{1,10}$/.test(trainNumber)) {
      throw new Error("Invalid train number");
    }

    const res = await fetch(
      `https://api.railradar.in/v1/trains/${encodeURIComponent(trainNumber)}/route?format=geojson&stops=true`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      },
    );

    if (!res.ok) {
      const body = await res.text();
      console.error("[RAILRADAR] Route geometry request failed:", {
        trainNumber,
        status: res.status,
        body,
      });
      throw new Error(`RailRadar route geometry request failed: ${res.status}`);
    }

    const payload = await res.json();
    if (!payload?.success && !payload?.data) {
      throw new Error("RailRadar returned an invalid route geometry response");
    }
    return payload;
  },
});

/**
 * Fetch the live arrivals/departures board for one station.
 */
export const getStationLiveBoard = action({
  args: {
    stationCode: v.string(),
    hours: v.optional(v.union(v.literal(2), v.literal(4), v.literal(6), v.literal(8))),
  },
  handler: async (_ctx, args) => {
    const apiKey = process.env.RAILRADAR_API_KEY;
    if (!apiKey) {
      throw new Error("RAILRADAR_API_KEY is not set in Convex environment variables");
    }

    const stationCode = args.stationCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,10}$/.test(stationCode)) {
      throw new Error("Invalid station code");
    }

    const hours = args.hours ?? 4;
    const res = await fetch(
      `https://api.railradar.in/v1/stations/${encodeURIComponent(stationCode)}/live?hours=${hours}`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      },
    );

    if (!res.ok) {
      const body = await res.text();
      console.error("[RAILRADAR] Station live-board request failed:", {
        stationCode,
        status: res.status,
        body,
      });
      throw new Error(`RailRadar station board request failed: ${res.status}`);
    }

    const payload = await res.json();
    if (!payload?.success || !payload?.data) {
      throw new Error("RailRadar returned an invalid station live-board response");
    }
    return payload;
  },
});
