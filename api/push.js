import request from '@/utils/request'

const UPDATE_UNI_CID_URL = '/system/user/profile/updateUniCid'

export function updateUniCid(cid = '') {
  return request({
    url: UPDATE_UNI_CID_URL,
    method: 'post',
    data: {
      params:cid
    },
    silent: true
  })
}

export function bindPushClient(cid) {
  return updateUniCid(cid)
}

export function unbindPushClient() {
  return updateUniCid('')
}
