import { useContext, useState } from 'react';
import { ApiError, key, send, useAction, useResource } from './api';
import { Button, Check, Feedback, form, LanguageContext, Modal, optional, Panel, ResourceState, Select, Status, TextField, useText, when } from './ui';
import type { MediaAsset } from './types';

export function EditorialImages({ eventId, markDirty }: { eventId?: string; markDirty?: (dirty: boolean) => void }) {
  const t = useText();
  const locale = useContext(LanguageContext);
  const base = '/media/admin/' + (eventId ? 'events/' + key(eventId) : 'platform');
  const source = useResource<{items: MediaAsset[]}>(base, 10000);
  const usage = useResource<{storedBytes: number; maxBytes: number; warning: boolean}>(!eventId ? '/media/admin/usage' : null);
  const result = useAction();
  const [choice, choose] = useState<{asset: MediaAsset; operation: 'publish' | 'delete'}>();
  const reload = () => { source.reload(); usage.reload(); };
  const actions = (asset: MediaAsset, operation: 'publish' | 'delete') => { result.clear(); choose({asset, operation}); };
  return <Panel title={eventId ? t('Copertă și galerie', 'Cover and gallery') : t('Imaginea platformei', 'Platform image')}>
    {usage.data && <p className={'notice ' + (usage.data.warning ? 'warning' : '')}>
      {t('Stocare imagini', 'Image storage')} · {Math.round(usage.data.storedBytes / 1048576)} / {Math.round(usage.data.maxBytes / 1048576)} MiB
    </p>}
    <form className="stack-small" onChange={() => markDirty?.(true)} onSubmit={(event) => {
      event.preventDefault();
      const target = event.currentTarget;
      const data = new FormData(target);
      const file = data.get('file');
      if (!(file instanceof File) || !file.size) return;
      void result.run(async () => {
        if (file.size > 10 * 1024 * 1024) {
          throw new ApiError(413);
        }
        await send(eventId ? base + '/' + (data.get('kind') === 'gallery' ? 'gallery' : 'cover') : base, 'POST', file);
        target.reset();
        markDirty?.(false);
        reload();
      }, t('Imagine încărcată ca ciornă.', 'Image uploaded as a draft.'));
    }}>
      {eventId && <Select label={t('Tip de imagine', 'Image type')} name="kind">
        <option value="cover">{t('Copertă', 'Cover')}</option><option value="gallery">{t('Galerie', 'Gallery')}</option>
      </Select>}
      <TextField label={t('Fișier imagine (maximum 10 MiB)', 'Image file (maximum 10 MiB)')} name="file" type="file"
        accept="image/avif,image/jpeg,image/png,image/webp" required/>
      <div><Button type="submit" primary disabled={result.pending}>{t('Încarcă imaginea', 'Upload image')}</Button></div>
    </form>
    <ResourceState source={source} empty={source.data?.items.length === 0 ? t('Nu sunt imagini încărcate.', 'No images are uploaded.') : undefined}>
      <ul className="rows" role="list">{source.data?.items.map((item) => <li className="row" key={item.id}>
        <div className="stack-small">
          <img className="editorial-preview" src={'/api/media/admin/assets/' + key(item.id)} alt={item.altText ?? t('Previzualizare imagine', 'Image preview')} loading="lazy"/>
          <div className="actions"><Status value={item.state}/><p className="hint">{when(item.createdAt, locale)}</p></div>
        </div>
        <div className="actions">
          {item.state === 'DRAFT' && <Button onClick={() => actions(item, 'publish')}>{t('Publică', 'Publish')}</Button>}
          <Button onClick={() => actions(item, 'delete')}>{item.state === 'DRAFT' ? t('Șterge ciorna', 'Delete draft') : t('Retrage imaginea', 'Withdraw image')}</Button>
        </div>
      </li>)}</ul>
    </ResourceState>
    <Feedback result={result}/>
    {choice && <Modal title={choice.operation === 'publish' ? t('Publică imaginea', 'Publish image') : t('Elimină imaginea', 'Remove image')}
      close={() => choose(undefined)}>
      <form className="stack" onSubmit={form((data) => result.run(async () => {
        const path = '/media/admin/assets/' + key(choice.asset.id);
        if (choice.operation === 'publish') await send(path + '/publication', 'PUT', { rightsConfirmed: data.has('rightsConfirmed'), altText: optional(data, 'altText') });
        else await send(path, 'DELETE');
        choose(undefined);
        reload();
      }, t('Imagine actualizată.', 'Image updated.')))}>
        {choice.operation === 'publish' ? <>
          <TextField label={t('Text alternativ', 'Alternative text')} name="altText" defaultValue={choice.asset.altText ?? ''} maxLength={200} required={choice.asset.kind === 'GALLERY'}/>
          <Check name="rightsConfirmed" label={t('Confirm că asociația are dreptul de publicare.', 'I confirm that the association has the right to publish.')} required/>
        </> : <p>{t('Confirmă eliminarea acestei imagini.', 'Confirm removal of this image.')}</p>}
        <div><Button primary type="submit" disabled={result.pending}>{t('Confirmă', 'Confirm')}</Button></div><Feedback result={result}/>
      </form>
    </Modal>}
  </Panel>;
}
