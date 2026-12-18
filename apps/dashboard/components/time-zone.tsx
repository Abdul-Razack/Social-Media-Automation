import { inputStyles } from "@/components/ui";

export function TimeZoneSelect({ value, timeZones, id = "timeZone" }: { value: string; timeZones: string[]; id?: string }) {
  // A browser can report a zone under an older name than the list uses.
  const zones = timeZones.includes(value) ? timeZones : [value, ...timeZones];
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Time zone
      </label>
      <select id={id} name="timeZone" defaultValue={value} className={inputStyles}>
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll("_", " ")}
          </option>
        ))}
      </select>
    </div>
  );
}
