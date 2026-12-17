import { inputStyles } from "@/components/ui";

export function TimeZoneSelect({ value, timeZones }: { value: string; timeZones: string[] }) {
  // A browser can report a zone under an older name than the list uses.
  const zones = timeZones.includes(value) ? timeZones : [value, ...timeZones];
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor="timeZone" className="text-sm font-medium">
        Time zone
      </label>
      <select id="timeZone" name="timeZone" defaultValue={value} className={inputStyles}>
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    </div>
  );
}
