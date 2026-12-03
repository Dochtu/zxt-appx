import request from '@/utils/request'

export function scanDeptQr(deptId, options = {}) {
  return request({
    url: '/system/dept/scanDeptQr',
    method: 'get',
    params: {
      deptId
    },
    ...options
  })
}
