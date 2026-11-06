import axios from 'axios'
export const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || 'http://localhost:4000/api', timeout: 15000 })
api.interceptors.request.use(config => {
  const token = localStorage.getItem('biolock-token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})
api.interceptors.response.use(response => response, error => {
  error.message = error.response?.data?.error || error.message || 'The request could not be completed.'
  return Promise.reject(error)
})
