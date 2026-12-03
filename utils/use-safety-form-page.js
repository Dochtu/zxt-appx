/**
 * safety-form-page 的 composable 适配层
 *
 * 背景：`utils/safety-form-page.js` 是 1,302 行的选项式 mixin，而 uni-app x 蒸汽模式
 * **不支持 mixin**。逐行改写风险极高（里面混着周期判定、草稿、乐观锁、聚合、归档等
 * 十余个相互耦合的动作），因此采用「适配器」而不是「重写」：
 *
 *   - 原 mixin 文件**一行不改**
 *   - 本文件把 data → reactive、computed → getter、methods → 绑定到同一对象的函数
 *   - created / beforeUnmount / watch 挂到 Vue 组合式钩子上
 *
 * 这样 `this.xxx` 在原实现里的语义完全保留，只是 `this` 的宿主从组件实例换成了响应式对象。
 *
 * 验证前置条件（已确认）：原 mixin 内部**没有**使用 `this.$refs` / `this.$emit` /
 * `this.$props` / `this.$nextTick` 等实例专属 API，因此不需要伪造实例接口。
 *
 * 用法：
 *   const page = useSafetyFormPage('safetyOfficer')
 *   // 模板里直接 page.safetyForm / page.model / page.formLoaded …
 *   // 脚本里注意 computed 是 getter（读 page.xxx 即可，无需 .value）
 */

import { reactive, watch, onUnmounted } from 'vue'
import { createSafetyPageMixin } from '@/utils/safety-form-page'

/**
 * 把选项式 mixin 实例化为一个响应式对象。
 * @param {string} defaultRoleKey 静态角色页的角色 key（组件内一般传 ''）
 * @returns {Object} reactive 对象：数据字段 + computed getter + 绑定后的方法
 */
export function useSafetyFormPage(defaultRoleKey) {
  const mixin = createSafetyPageMixin(defaultRoleKey)

  // 1) data → reactive
  const vm = reactive(mixin.data ? mixin.data() : {})

  // 2) computed → getter（this 绑定到 vm，getter 内部对其他字段的读取仍可被追踪）
  const computedDefs = mixin.computed || {}
  Object.keys(computedDefs).forEach(key => {
    Object.defineProperty(vm, key, {
      get: computedDefs[key].bind(vm),
      enumerable: true,
      configurable: true
    })
  })

  // 3) methods → 绑定到 vm 的函数（方法之间用 this.xxx() 互相调用仍然成立）
  const methodDefs = mixin.methods || {}
  Object.keys(methodDefs).forEach(key => {
    vm[key] = methodDefs[key].bind(vm)
  })

  // 4) watch → 组合式 watch
  const watchDefs = mixin.watch || {}
  Object.keys(watchDefs).forEach(key => {
    const def = watchDefs[key]
    const handler = typeof def === 'function' ? def : (def && def.handler)
    if (typeof handler !== 'function') return
    const options = (def && typeof def === 'object') ? { immediate: def.immediate === true } : {}
    watch(() => vm[key], (val, oldVal) => {
      handler.call(vm, val, oldVal)
    }, options)
  })

  // 5) created：同步执行（让首屏渲染前就装载好模型，避免闪一下空表）
  if (typeof mixin.created === 'function') {
    mixin.created.call(vm)
  }

  // 6) beforeUnmount：清理事件监听与跨周期定时器
  onUnmounted(() => {
    if (typeof mixin.beforeUnmount === 'function') {
      mixin.beforeUnmount.call(vm)
    }
  })

  return vm
}
