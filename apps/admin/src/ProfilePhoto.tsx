import {useEffect,useRef,useState} from 'react';
import {Alert,Avatar,Box,Button,TextField,Typography} from '@mui/material';
import {useGetIdentity,useNotify,usePermissions,useRefresh,useTranslate,type RaRecord} from 'react-admin';
import {PROFILE_PHOTO_LIMIT,profilePhotoTypes,validPhotoInput} from '@wafou/domain';
import {api} from './api';

async function preparePhoto(file:File):Promise<Blob> {
 if(!validPhotoInput(file.type,file.size))throw new Error('photo.invalid');
 let bitmap:ImageBitmap;
 try {bitmap=await createImageBitmap(file);}catch{throw new Error('photo.invalid');}
 try {
  if(bitmap.width<1||bitmap.height<1||bitmap.width>12000||bitmap.height>12000)throw new Error('photo.invalid');
  const ratio=Math.min(1,640/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
  const context=canvas.getContext('2d');if(!context)throw new Error('photo.invalid');
  context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('photo.invalid')),'image/jpeg',0.85));
  if(blob.size>PROFILE_PHOTO_LIMIT)throw new Error('photo.invalid');return blob;
 }finally{bitmap.close();}
}
export function ProfilePhoto({profile,onSaved}:{profile:RaRecord;onSaved?:()=>void}) {
 const t=useTranslate();const notify=useNotify();const refresh=useRefresh();const {data:identity}=useGetIdentity();const {permissions=[]}=usePermissions<string[]>();
 const canEdit=identity?.id===profile.user_id||permissions.includes('accounts.manage');
 const [url,setUrl]=useState<string>();const [loadError,setLoadError]=useState(false);const [file,setFile]=useState<File>();const [reason,setReason]=useState('');const [busy,setBusy]=useState(false);
 const pending=useRef<{file:File;fileId:string}|null>(null);
 useEffect(()=>{
  let active=true;let created:string|undefined;setUrl(undefined);setLoadError(false);
  if(profile.photo_file_id)void api.profilePhoto(String(profile.photo_file_id)).then(blob=>{
   if(!active)return;if(!blob)setLoadError(true);else{created=URL.createObjectURL(blob);setUrl(created);}
  });
  return()=>{active=false;if(created)URL.revokeObjectURL(created);};
 },[profile.photo_file_id,profile.id]);
 useEffect(()=>{setFile(undefined);setReason('');pending.current=null;},[profile.id]);
 async function save(remove=false) {
  if(busy||!canEdit||(!remove&&!file))return;
  if(identity?.id!==profile.user_id&&reason.trim().length<3){notify('billing.errors.reason',{type:'warning'});return;}
  setBusy(true);
  try {
   let fileId:string|null=null;
   if(!remove&&file){
    if(pending.current?.file===file)fileId=pending.current.fileId;
    else {
     const blob=await preparePhoto(file);
     const uploaded=await api.uploadProfilePhoto(blob);
     if(uploaded.error)throw uploaded.error;fileId=uploaded.data.$id;pending.current={file,fileId};
    }
   }
   const {error}=await api.rpc('set_profile_photo',{p_profile_id:profile.id,p_file_id:fileId,p_expected_version:profile.version,p_reason:reason.trim()||null});
   if(error){if(error.code==='40001'){notify('app.errors.conflict',{type:'error'});refresh();return;}throw error;}
   setFile(undefined);pending.current=null;setReason('');notify('photo.success',{type:'success'});refresh();onSaved?.();
  }catch(error){notify(error instanceof Error&&error.message==='photo.invalid'?'photo.invalid':'photo.failed',{type:'error'});}
  finally{setBusy(false);}
 }
 return <Box sx={{p:2,mb:2,border:1,borderColor:'divider',borderRadius:2,maxWidth:680}}>
  <Typography component="h2" variant="h6" sx={{mb:2}}>{t('photo.title')}</Typography>
  <Avatar src={url} alt={t('photo.title')} sx={{width:100,height:100,mb:2}} imgProps={{onError:()=>setLoadError(true)}}>{String(profile.display_name??'').slice(0,1)}</Avatar>
  {!profile.photo_file_id&&<Typography>{t('photo.missing')}</Typography>}
  {loadError&&<Alert severity="warning">{t('photo.failed')}</Alert>}
  {canEdit?<>
   <Alert severity="info" sx={{my:2}}>{t('photo.notice')}</Alert>
   <Button component="label" disabled={busy}>{t('photo.choose')}<input aria-label={t('photo.choose')} hidden type="file" accept={profilePhotoTypes.join(',')} onChange={event=>{const selected=event.target.files?.[0];pending.current=null;setFile(selected);event.target.value='';}}/></Button>
   {file&&<Typography sx={{overflowWrap:'anywhere'}}>{file.name}</Typography>}
   <TextField label={t('photo.reason')} value={reason} onChange={event=>setReason(event.target.value)} disabled={busy} fullWidth sx={{my:2}} inputProps={{maxLength:1000}}/>
   <Box sx={{display:'flex',flexWrap:'wrap',gap:1}}><Button variant="contained" disabled={busy||!file} onClick={()=>void save()}>{t('photo.save')}</Button>
   {profile.photo_file_id&&<Button disabled={busy} onClick={()=>void save(true)}>{t('photo.remove')}</Button>}</Box>
  </>:<Typography variant="body2" color="text.secondary">{t('photo.readOnly')}</Typography>}
 </Box>;
}
