// Development only, before the page's module scripts run: a production service
// worker left registered on the origin answers /_next/static cache-first, so a
// stale client bundle can keep a post-hydration cleanup from ever running.
// Unregister every worker and delete every origin cache (old pi-web names too),
// then reload once only when something succeeded. Per-operation failures are
// swallowed so a refused API cannot loop the reload.
export const DEV_SERVICE_WORKER_CLEANUP_SCRIPT = `(function(){var changed=false;function outcome(run){return Promise.resolve().then(run).then(function(done){if(done)changed=true},function(){})}function sweepAll(list,remove){return Promise.resolve().then(list).then(function(items){return Promise.all(items.map(function(item){return outcome(function(){return remove(item)})}))}).catch(function(){})}Promise.all([sweepAll(function(){return navigator.serviceWorker.getRegistrations()},function(registration){return registration.unregister()}),sweepAll(function(){return caches.keys()},function(key){return caches.delete(key)})]).then(function(){if(changed)window.location.reload()})})();`;
