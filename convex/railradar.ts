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
 * Fetch the complete train directory once per browser cache.
 * The browser stores the result in localStorage; this action only runs on a cache miss.
 */
export const getTrainDirectory = action({
  args: {},
  handler: async () => {
    const apiKey = process.env.RAILRADAR_API_KEY;
    if (!apiKey) {
      throw new Error("RAILRADAR_API_KEY is not set in Convex environment variables");
    }

    const res = await fetch("https://api.railradar.in/v1/lookup/trains", {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      const body = await res.text();
      console.error("[RAILRADAR] Train directory error:", {
        status: res.status,
        statusText: res.statusText,
        body,
      });
      throw new Error(`RailRadar train directory request failed: ${res.status}`);
    }

    const payload = await res.json();
    if (!payload?.success || !payload?.data) {
      throw new Error("RailRadar returned an invalid train directory response");
    }

    // Convex limits the number of fields in an object. RailRadar returns
    // the directory as a map with more than 13,000 keys, so convert it to
    // an array before returning it from this action.
    const directory = Array.isArray(payload.data)
      ? payload.data
      : Object.entries(payload.data).map(([train_number, train_name]) => ({
          train_number,
          train_name: String(train_name ?? ""),
        }));

    return {
      ...payload,
      data: directory,
    };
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
