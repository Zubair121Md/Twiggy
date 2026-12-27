import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ALLERGENS, CITIES, DIETS, type User } from "./types";

/** Delivery and diet fields shared by sign-up and the profile editor. */
export function ProfileFields({ user }: { user?: User }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="diet">Diet</Label>
          <NativeSelect id="diet" name="diet" defaultValue={user?.diet ?? "veg"} className="w-full">
            {DIETS.map(({ value, label }) => (
              <NativeSelectOption key={value} value={value}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="city">City</Label>
          <NativeSelect id="city" name="city" defaultValue={user?.city ?? "Bengaluru"} className="w-full">
            {CITIES.map((city) => (
              <NativeSelectOption key={city} value={city}>
                {city}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="addressLine">Delivery address</Label>
        <Input id="addressLine" name="addressLine" required autoComplete="street-address" defaultValue={user?.addressLine} placeholder="12, 5th Cross, Indiranagar" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="budget">Usual budget per order (₹)</Label>
        <Input id="budget" name="budget" type="number" inputMode="numeric" min={50} max={20000} required defaultValue={user?.budget ?? 500} />
      </div>
      <fieldset>
        <legend className="text-sm font-medium">Allergens to avoid</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {ALLERGENS.map(({ value, label }) => (
            <label
              key={value}
              className="cursor-pointer rounded-full border border-input px-3 py-1.5 text-sm transition-colors has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <input type="checkbox" name="allergens" value={value} defaultChecked={user?.allergens.includes(value)} className="sr-only" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}

export function readProfile(form: FormData) {
  return {
    diet: String(form.get("diet")),
    city: String(form.get("city")),
    addressLine: String(form.get("addressLine")).trim(),
    budget: Number(form.get("budget")),
    allergens: form.getAll("allergens").map(String),
  };
}
