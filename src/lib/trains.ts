export type TrainDirectoryEntry = {
  train_number: string;
  train_name: string;
  [key: string]: unknown;
};

let directoryPromise: Promise<TrainDirectoryEntry[]> | null = null;

/**
 * Reads the committed train directory. The browser can cache this static file;
 * this function never calls RailRadar or any other train-data API.
 */
export function loadTrainDirectory(): Promise<TrainDirectoryEntry[]> {
  if (!directoryPromise) {
    directoryPromise = fetch(`${import.meta.env.BASE_URL}trains.json`, {
      cache: "force-cache",
    }).then(async (response) => {
      if (!response.ok) {
        throw new Error(`Could not load trains.json: HTTP ${response.status}`);
      }

      const payload = await response.json();
      const raw = payload?.data ?? payload;
      if (Array.isArray(raw)) {
        return raw
          .map((item: any) => ({
            ...item,
            train_number: String(item?.train_number ?? item?.trainNumber ?? item?.number ?? "").trim(),
            train_name: String(item?.train_name ?? item?.trainName ?? item?.name ?? "").trim(),
          }))
          .filter((item: TrainDirectoryEntry) => item.train_number);
      }

      if (raw && typeof raw === "object") {
        return Object.entries(raw).map(([number, name]) => ({
          train_number: String(number),
          train_name: String(name ?? ""),
        }));
      }

      throw new Error("trains.json has an unsupported format");
    }).catch((error) => {
      directoryPromise = null;
      throw error;
    });
  }

  return directoryPromise;
}
