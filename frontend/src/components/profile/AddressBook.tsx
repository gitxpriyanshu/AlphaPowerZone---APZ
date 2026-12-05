import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Edit3, Trash2, CheckCircle2, MapPin } from 'lucide-react';
import toast from 'react-hot-toast';
import axiosInstance from '@config/axiosInstance';
import Button from '@components/ui/Button';
import Input from '@components/ui/Input';
import { cn } from '@utils/cn';

interface Address {
  id: string;
  name: string;
  phone: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

const EMPTY = { name: '', phone: '', line1: '', line2: '', city: '', state: '', pincode: '', isDefault: false };

/** Profile → Addresses: add, edit, delete and pick the default delivery address. */
const AddressBook: React.FC = () => {
  const qc = useQueryClient();
  const { data: addresses = [], isLoading } = useQuery<Address[]>({
    queryKey: ['addresses'],
    queryFn: async () => (await axiosInstance.get('/addresses')).data.data,
  });
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const refresh = () => qc.invalidateQueries({ queryKey: ['addresses'] });

  const openNew = () => {
    setForm({ ...EMPTY, isDefault: addresses.length === 0 });
    setEditing('new');
  };

  const openEdit = (a: Address) => {
    setForm({ name: a.name, phone: a.phone, line1: a.line1, line2: a.line2 || '', city: a.city, state: a.state, pincode: a.pincode, isDefault: a.isDefault });
    setEditing(a.id);
  };

  const lookupPincode = async (pincode: string) => {
    setForm((f) => ({ ...f, pincode }));
    if (!/^[1-9][0-9]{5}$/.test(pincode)) return;
    try {
      const res = await fetch(`https://api.postalpincode.in/pincode/${pincode}`);
      const data = await res.json();
      const po = data?.[0]?.Status === 'Success' ? data[0].PostOffice?.[0] : null;
      if (po) setForm((f) => ({ ...f, city: f.city || po.District, state: f.state || po.State }));
    } catch {
      /* the customer can type city and state */
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...form, phone: form.phone.replace(/\D/g, '').slice(-10), line2: form.line2 || undefined };
      if (editing === 'new') await axiosInstance.post('/addresses', body);
      else await axiosInstance.put(`/addresses/${editing}`, body);
      toast.success(editing === 'new' ? 'Address added' : 'Address updated');
      setEditing(null);
      refresh();
    } catch {
      /* error toast from the interceptor */
    } finally {
      setSaving(false);
    }
  };

  const remove = async (a: Address) => {
    if (!window.confirm(`Delete the address for ${a.name}, ${a.city}?`)) return;
    try {
      await axiosInstance.delete(`/addresses/${a.id}`);
      toast.success('Address deleted');
      if (editing === a.id) setEditing(null);
      refresh();
    } catch {
      /* shown by the interceptor */
    }
  };

  const makeDefault = async (a: Address) => {
    try {
      await axiosInstance.patch(`/addresses/${a.id}/default`);
      refresh();
    } catch {
      /* shown by the interceptor */
    }
  };

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between gap-4">
        <h3 className="text-3xl sm:text-4xl font-black font-display italic uppercase tracking-tighter">My Addresses</h3>
        {editing === null && (
          <Button variant="outline" size="sm" onClick={openNew}>
            <Plus size={16} className="mr-2" /> Add New
          </Button>
        )}
      </div>

      {editing !== null && (
        <form onSubmit={save} className="premium-card p-6 sm:p-8 space-y-5">
          <h4 className="font-black uppercase">{editing === 'new' ? 'New address' : 'Edit address'}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <Input label="Full name" value={form.name} onChange={set('name')} autoComplete="name" required />
            <Input label="Mobile number" value={form.phone} onChange={set('phone')} inputMode="numeric" autoComplete="tel-national" placeholder="10-digit mobile" required />
          </div>
          <Input label="House no., building, street" value={form.line1} onChange={set('line1')} autoComplete="address-line1" required />
          <Input label="Area, landmark (optional)" value={form.line2} onChange={set('line2')} autoComplete="address-line2" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <Input label="PIN code" value={form.pincode} onChange={(e) => lookupPincode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="postal-code" required />
            <Input label="City" value={form.city} onChange={set('city')} autoComplete="address-level2" required />
            <Input label="State" value={form.state} onChange={set('state')} autoComplete="address-level1" required />
          </div>
          <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
            <input type="checkbox" checked={form.isDefault} onChange={(e) => setForm((f) => ({ ...f, isDefault: e.target.checked }))} className="accent-brand-accent w-4 h-4" />
            Use as my default address
          </label>
          <div className="flex gap-3">
            <Button type="submit" isLoading={saving}>Save Address</Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        </form>
      )}

      {isLoading ? (
        <p className="text-brand-text-muted">Loading addresses…</p>
      ) : addresses.length === 0 && editing === null ? (
        <div className="premium-card py-16 text-center space-y-4">
          <MapPin size={40} className="mx-auto text-brand-text-muted opacity-30" />
          <p className="text-brand-text-secondary font-bold">No saved addresses yet.</p>
          <Button variant="outline" size="sm" onClick={openNew}>Add an address</Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {addresses.map((a) => (
            <div
              key={a.id}
              className={cn('premium-card p-6 sm:p-8 border-2 relative', a.isDefault ? 'border-brand-accent bg-brand-accent/5' : 'border-brand-border')}
            >
              {a.isDefault && (
                <span className="absolute top-4 right-4 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-brand-accent">
                  <CheckCircle2 size={12} /> Default
                </span>
              )}
              <h4 className="text-lg font-bold mb-1 pr-20">{a.name}</h4>
              <p className="text-sm text-brand-text-secondary leading-relaxed">
                {a.line1}
                {a.line2 ? `, ${a.line2}` : ''}, {a.city}, {a.state} – {a.pincode}
              </p>
              <p className="text-sm text-brand-text-secondary mt-1">Mobile: {a.phone}</p>
              <div className="flex flex-wrap gap-4 mt-5">
                <button onClick={() => openEdit(a)} className="text-xs font-black uppercase tracking-widest hover:text-brand-accent flex items-center gap-1.5">
                  <Edit3 size={13} /> Edit
                </button>
                <button onClick={() => remove(a)} className="text-xs font-black uppercase tracking-widest text-brand-error hover:opacity-70 flex items-center gap-1.5">
                  <Trash2 size={13} /> Delete
                </button>
                {!a.isDefault && (
                  <button onClick={() => makeDefault(a)} className="text-xs font-black uppercase tracking-widest text-brand-text-muted hover:text-brand-accent">
                    Make default
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default AddressBook;
