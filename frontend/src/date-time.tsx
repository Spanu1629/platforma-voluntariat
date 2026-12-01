import { useState } from 'react';
import { Select, TextField, useText } from './ui';

const options = (length: number) => Array.from({ length }, (_, index) => String(index).padStart(2, '0'));
const hours = options(24);
const minutes = options(60);

export function ClockField({ label, value, onChange, midnight = false, required = false }: {
  label: string; value: string; onChange: (value: string) => void; midnight?: boolean; required?: boolean;
}) {
  const t = useText();
  const [hour = '', minute = ''] = value.split(':');
  return <fieldset className="stack-small">
    <legend>{label}</legend>
    <div className="two-fields">
      <Select label={t('Oră', 'Hour')} value={hour} required={required || !!minute}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next + ':' + (next === '24' ? '00' : minute));
        }}>
        <option value="">–</option>
        {hours.map((number) => <option key={number}>{number}</option>)}
        {midnight && <option value="24">{t('24 · Sfârșitul zilei', '24 · End of day')}</option>}
      </Select>
      <Select label={t('Minute', 'Minutes')} value={minute} required={required || !!hour}
        onChange={(event) => onChange(hour + ':' + event.target.value)}>
        <option value="">–</option>
        {(hour === '24' ? ['00'] : minutes).map((number) => <option key={number}>{number}</option>)}
      </Select>
    </div>
  </fieldset>;
}

export function DateTimeField({ label, name, value, defaultValue = '', onChange, required = false }: {
  label: string; name?: string; value?: string; defaultValue?: string; onChange?: (value: string) => void; required?: boolean;
}) {
  const t = useText();
  const [initial, set] = useState(defaultValue);
  const [date = '', time = ''] = (value ?? initial).split('T');
  const filled = required || !!date || /\d/.test(time);
  const update = (day: string, clock: string) => (onChange ?? set)(day + 'T' + clock);
  return <fieldset className="stack-small">
    <legend>{label}</legend>
    <TextField label={t('Dată', 'Date')} type="date" value={date} required={filled}
      onChange={(event) => update(event.target.value, time)}/>
    <ClockField label={t('Ora locală', 'Local time')} value={time} required={filled} onChange={(clock) => update(date, clock)}/>
    {name && <input type="hidden" name={name} value={filled ? date + 'T' + time : ''}/>}
  </fieldset>;
}
