import os
import json
from flask import Flask, request, jsonify, render_template, send_from_directory
from flask_cors import CORS
from ticket_parser import parse_ticket_data
from composer_automator import ComposerAutomator
from composer_client import generate_composer_script

app = Flask(__name__, template_folder='templates', static_folder='static')
CORS(app)

automator = ComposerAutomator()

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/status', methods=['GET'])
def get_browser_status():
    """Checks whether Helium or Chrome is running with remote debugging on port 9222."""
    res = automator.connect()
    return jsonify(res)

@app.route('/api/parse-ticket', methods=['POST'])
def parse_ticket():
    """Parses ticket data from JSON or raw text."""
    payload = request.get_json(silent=True) or {}
    raw_text = payload.get('raw_text', '')
    if not raw_text and isinstance(payload, dict):
        parsed = parse_ticket_data(payload)
    else:
        parsed = parse_ticket_data(raw_text)
    return jsonify({'success': True, 'data': parsed})

@app.route('/api/generate-script', methods=['POST'])
def generate_script_endpoint():
    """Generates the standalone JS snippet for DevTools console execution."""
    payload = request.get_json(silent=True) or {}
    page_data = payload.get('page_data', {})
    script = generate_composer_script(page_data)
    return jsonify({'success': True, 'script': script})

@app.route('/api/build', methods=['POST'])
def execute_build():
    """Executes the automated page creation on the active browser session."""
    payload = request.get_json(silent=True) or {}
    page_data = payload.get('page_data', {})
    if not page_data:
        return jsonify({'success': False, 'error': 'No page data provided'}), 400

    logs = []
    def log_cb(msg):
        logs.append(msg)

    result = automator.execute_build(page_data, log_callback=log_cb)
    return jsonify({
        'success': result.get('success', False),
        'result': result,
        'logs': logs
    })

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5005))
    print(f"=======================================================")
    print(f" 🚀 DDC COMPOSER PAGE BUILDER RUNNING ON PORT {port}")
    print(f" URL: http://localhost:{port}")
    print(f"=======================================================")
    app.run(host='0.0.0.0', port=port, debug=True)
